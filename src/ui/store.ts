import { DEFAULTS } from '../core/defaults';
import { MAX_MODULATORS, MAX_OSCILLATORS } from '../core/limits';
import { defaultWavName, normaliseWavName } from '../core/slug';
import { targetLabel, withoutFilter, withoutOscillator, type Pruned } from '../core/targets';
import type { Lfo, Oscillator, Patch } from '../core/types';
import type { AppError } from '../errors/appError';
import {
  banner,
  filterSwitched,
  FIX_FIELDS_FIRST,
  modulatorAdded,
  modulatorLimit,
  modulatorRemoved,
  oscillatorAdded,
  oscillatorLimit,
  oscillatorRemoved,
} from '../errors/messages';
import { AudioBlockedError, AudioInitError, LivePlayer } from '../engine/live';
import { renderOffline, type RenderResult } from '../engine/offline';
import { downloadBlob } from '../export/download';
import { encodeWav } from '../export/wav';
import { loadDefaultPreset } from '../presets';

/** The id of a number box on the page. */
export type FieldName = string;

export const oscillatorField = (id: number, field: 'waveform' | 'frequency' | 'detune' | 'gain') => `osc-${id}-${field}`;

export const modulatorField = (id: number, field: 'target' | 'waveform' | 'rate' | 'depth') => `mod-${id}-${field}`;

export interface State {
  patch: Patch;
  /** One per oscillator, so a card keeps its typed text and errors when another is removed. Not saved. */
  oscillatorIds: number[];
  /** One per modulator, for the same reason. Not saved. */
  modulatorIds: number[];
  /** Goes up when a whole patch is loaded, so fields drop any half-typed text. */
  revision: number;
  fileName: string;
  fieldErrors: Record<FieldName, string>;
  banners: AppError[];
  busy: boolean;
  playing: boolean;
  autoPlay: boolean;
  /** The filter settings to restore when it is turned back on. Not saved. */
  lastFilter: NonNullable<Patch['filter']>;
  /** Text for the screen reader live regions. */
  announcement: { id: number; text: string; urgent: boolean };
}

/** Full scale plus a little room for rounding error (spec section 9.4). */
const CLIPPING_PEAK = 1.0001;
/** Quieter than this counts as silent (spec section 9.4). */
const SILENT_PEAK = 0.0001;
const MAX_BANNERS = 3;
const BANNER_SECONDS = 6;
const AUTO_PLAY_DELAY_MS = 150;
/** Every number box in page order, used to find the first invalid one. */
function fieldOrder(state: State): FieldName[] {
  return [
    ...state.oscillatorIds.flatMap((id) => [
      oscillatorField(id, 'frequency'),
      oscillatorField(id, 'detune'),
      oscillatorField(id, 'gain'),
    ]),
    'noise-gain',
    ...(state.patch.filter ? ['filter-frequency', 'filter-q'] : []),
    ...state.modulatorIds.flatMap((id) => [modulatorField(id, 'rate'), modulatorField(id, 'depth')]),
    'duration',
  ];
}

const spokenText = ({ severity, message }: AppError) => `${severity === 'success' ? '' : `${severity}: `}${message}`;

const errorDetails = (error: unknown) => [error instanceof Error ? `${error.name}: ${error.message}` : String(error)];

export function createStore(player: Pick<LivePlayer, 'play' | 'stop'> = new LivePlayer()) {
  let nextId = 1;
  const newIds = (list: unknown[]) => list.map(() => nextId++);

  const patch = loadDefaultPreset();
  let state: State = {
    patch,
    oscillatorIds: newIds(patch.oscillators),
    modulatorIds: newIds(patch.modulation),
    lastFilter: { ...DEFAULTS.addedFilter },
    revision: 0,
    fileName: defaultWavName(patch.name),
    fieldErrors: {},
    banners: [],
    busy: false,
    playing: false,
    autoPlay: false,
    announcement: { id: 0, text: '', urgent: false },
  };
  const listeners = new Set<() => void>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let autoPlayTimer: ReturnType<typeof setTimeout> | undefined;

  function set(change: Partial<State>) {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  }

  function announce(text: string, urgent: boolean) {
    set({ announcement: { id: state.announcement.id + 1, text, urgent } });
  }

  function dismiss(code: string) {
    clearTimeout(timers.get(code));
    timers.delete(code);
    set({ banners: state.banners.filter((b) => b.code !== code) });
  }

  /** `spoken` replaces the usual screen reader text. */
  function show(error: AppError, spoken?: string) {
    clearTimeout(timers.get(error.code));
    const others = state.banners.filter((b) => b.code !== error.code);
    set({ banners: [error, ...others].slice(0, MAX_BANNERS) });
    announce(spoken ?? spokenText(error), error.severity === 'error');
    if (error.severity === 'success' || error.severity === 'info') {
      timers.set(
        error.code,
        setTimeout(() => dismiss(error.code), BANNER_SECONDS * 1000),
      );
    }
  }

  function setFieldError(field: FieldName, message: string | null) {
    // A card that has just been removed can still report an error.
    if (!fieldOrder(state).includes(field)) return;
    const fieldErrors = { ...state.fieldErrors };
    if (message === null) delete fieldErrors[field];
    else fieldErrors[field] = message;
    set({ fieldErrors });
  }

  function setOscillator(id: number, change: Partial<Oscillator>) {
    const index = state.oscillatorIds.indexOf(id);
    changePatch({ oscillators: state.patch.oscillators.map((o, i) => (i === index ? { ...o, ...change } : o)) });
  }

  function setFilterEnabled(on: boolean) {
    const { filter, ...rest } = state.patch;
    if (on === (filter !== undefined)) return;
    if (on) {
      replacePatch({ ...rest, filter: { ...state.lastFilter } });
      announce(filterSwitched(on), false);
      return;
    }
    // Errors on hidden fields would block Play and Export with nothing to fix.
    const pruned = withoutFilter(rest.modulation);
    const { modulatorIds, fieldErrors } = afterPruning(pruned, (f) => f.startsWith('filter-'));
    replacePatch({ ...rest, modulation: pruned.modulation }, { lastFilter: filter!, modulatorIds, fieldErrors });
    reportRemoved(pruned, targetLabel('filter.frequency'), filterSwitched(on));
  }

  /** The modulator ids and field errors left after D-14 removes modulators. `gone` matches other fields that went too. */
  function afterPruning({ kept }: Pruned, gone: (field: FieldName) => boolean) {
    const removed = state.modulatorIds.filter((_, i) => !kept[i]).map((id) => `mod-${id}-`);
    const fieldErrors = Object.fromEntries(
      Object.entries(state.fieldErrors).filter(([f]) => !gone(f) && !removed.some((prefix) => f.startsWith(prefix))),
    );
    return { modulatorIds: state.modulatorIds.filter((_, i) => kept[i]), fieldErrors };
  }

  /** Says what changed, adding I-MODULATORS-REMOVED if D-14 removed any modulators. */
  function reportRemoved({ kept }: Pruned, label: string, text: string) {
    const count = kept.filter((k) => !k).length;
    if (count === 0) {
      announce(text, false);
      return;
    }
    const removed = banner('I-MODULATORS-REMOVED', { count, label });
    // Spoken together, because a second announcement would cut off the first.
    show(removed, `${text} ${spokenText(removed)}`);
  }

  function setFilter(change: Partial<NonNullable<Patch['filter']>>) {
    if (state.patch.filter) changePatch({ filter: { ...state.patch.filter, ...change } });
  }

  function setNoise(change: Partial<Patch['noise']>) {
    changePatch({ noise: { ...state.patch.noise, ...change } });
  }

  /** Returns the new oscillator's id, or null if there is no room. */
  function addOscillator(): number | null {
    const { oscillators } = state.patch;
    if (oscillators.length >= MAX_OSCILLATORS) {
      announce(oscillatorLimit(MAX_OSCILLATORS), false);
      return null;
    }
    const id = nextId++;
    changePatch(
      { oscillators: [...oscillators, { ...DEFAULTS.addedOscillator }] },
      { oscillatorIds: [...state.oscillatorIds, id] },
    );
    announce(oscillatorAdded(oscillators.length + 1), false);
    return id;
  }

  /** Returns the id of the oscillator that should get focus, or null if this one has to stay. */
  function removeOscillator(id: number): number | null {
    const index = state.oscillatorIds.indexOf(id);
    if (index < 0 || state.oscillatorIds.length === 1) return null;
    const oscillatorIds = state.oscillatorIds.filter((other) => other !== id);
    const prefix = oscillatorField(id, 'frequency').replace(/frequency$/, '');
    const pruned = withoutOscillator(state.patch.modulation, index);
    const { modulatorIds, fieldErrors } = afterPruning(pruned, (f) => f.startsWith(prefix));
    changePatch(
      { oscillators: state.patch.oscillators.filter((_, i) => i !== index), modulation: pruned.modulation },
      { oscillatorIds, modulatorIds, fieldErrors },
    );
    reportRemoved(pruned, `Oscillator ${index + 1}`, oscillatorRemoved(index + 1, oscillatorIds.length));
    return oscillatorIds[Math.min(index, oscillatorIds.length - 1)] ?? null;
  }

  /** Returns the new modulator's id, or null if there is no room. */
  function addLfo(): number | null {
    const { modulation } = state.patch;
    if (modulation.length >= MAX_MODULATORS) {
      announce(modulatorLimit(MAX_MODULATORS), false);
      return null;
    }
    const id = nextId++;
    changePatch(
      { modulation: [...modulation, { ...DEFAULTS.addedLfo }] },
      { modulatorIds: [...state.modulatorIds, id] },
    );
    announce(modulatorAdded(modulation.length + 1, 'LFO'), false);
    return id;
  }

  /** Returns the id of the modulator that should get focus, or null if none are left. */
  function removeModulator(id: number): number | null {
    const index = state.modulatorIds.indexOf(id);
    if (index < 0) return null;
    const modulatorIds = state.modulatorIds.filter((other) => other !== id);
    const prefix = `mod-${id}-`;
    const fieldErrors = Object.fromEntries(Object.entries(state.fieldErrors).filter(([f]) => !f.startsWith(prefix)));
    changePatch({ modulation: state.patch.modulation.filter((_, i) => i !== index) }, { modulatorIds, fieldErrors });
    announce(modulatorRemoved(index + 1, modulatorIds.length), false);
    return modulatorIds[Math.min(index, modulatorIds.length - 1)] ?? null;
  }

  function setLfo(id: number, change: Partial<Omit<Lfo, 'source'>>) {
    const index = state.modulatorIds.indexOf(id);
    changePatch({
      modulation: state.patch.modulation.map((m, i) => (i === index && m.source === 'lfo' ? { ...m, ...change } : m)),
    });
  }

  /** `also` is for state that has to change at the same moment as the patch. */
  function changePatch(change: Partial<Patch>, also: Partial<State> = {}) {
    replacePatch({ ...state.patch, ...change }, also);
  }

  function replacePatch(patch: Patch, also: Partial<State> = {}) {
    // Leaving a field also sends its value, so check that something really changed.
    const changed = JSON.stringify(patch) !== JSON.stringify(state.patch);
    set({ ...also, patch });
    if (!changed || !state.autoPlay) return;
    clearTimeout(autoPlayTimer);
    autoPlayTimer = setTimeout(() => {
      if (!firstInvalid()) void play();
    }, AUTO_PLAY_DELAY_MS);
  }

  function setAutoPlay(autoPlay: boolean) {
    clearTimeout(autoPlayTimer);
    set({ autoPlay });
  }

  const firstInvalid = () => fieldOrder(state).find((f) => state.fieldErrors[f] !== undefined);

  async function play(): Promise<void> {
    clearTimeout(autoPlayTimer);
    ['E-AUDIO-INIT', 'E-AUDIO-BLOCKED', 'E-RENDER-FAIL'].forEach(dismiss);
    set({ playing: true });
    try {
      await player.play(state.patch, () => set({ playing: false }));
    } catch (error) {
      console.error(error);
      set({ playing: false });
      const retry = { label: 'Retry', run: () => void play() };
      const details = errorDetails(error);
      if (error instanceof AudioInitError) show(banner('E-AUDIO-INIT', {}, { details, actions: [retry] }));
      else if (error instanceof AudioBlockedError) show(banner('E-AUDIO-BLOCKED', {}, { details, actions: [retry] }));
      else {
        show(
          banner('E-RENDER-FAIL', {}, {
            details,
            actions: [retry, { label: 'Load Default preset', run: loadDefault }],
          }),
        );
      }
    }
  }

  function stop() {
    clearTimeout(autoPlayTimer);
    player.stop();
    set({ playing: false });
  }

  /** Plays, or stops if already playing. Returns the first invalid field, which should get focus, or null. */
  function togglePlay(): FieldName | null {
    if (state.playing) {
      stop();
      return null;
    }
    const invalid = firstInvalid();
    if (invalid) {
      announce(FIX_FIELDS_FIRST, true);
      return invalid;
    }
    void play();
    return null;
  }

  function loadDefault() {
    const next = loadDefaultPreset();
    stop();
    set({
      patch: next,
      oscillatorIds: newIds(next.oscillators),
      modulatorIds: newIds(next.modulation),
      lastFilter: { ...DEFAULTS.addedFilter },
      revision: state.revision + 1,
      fileName: defaultWavName(next.name),
      fieldErrors: {},
      banners: [],
    });
  }

  /** Returns the first invalid field, which should get focus, or null once the export has been tried. */
  async function exportWav(): Promise<FieldName | null> {
    const invalid = firstInvalid();
    if (invalid) {
      announce(FIX_FIELDS_FIRST, true);
      return invalid;
    }
    if (state.busy) return null;

    const { patch: current } = state;
    const { sampleRate, bitDepth } = current.export;
    const fileName = normaliseWavName(state.fileName, current.name);
    const retry = { label: 'Retry', run: () => void exportWav() };
    ['E-RENDER-FAIL', 'E-EXPORT-FAIL', 'W-CLIPPING', 'W-SILENT'].forEach(dismiss);
    set({ busy: true, fileName });
    try {
      let render: RenderResult;
      try {
        render = await renderOffline(current);
      } catch (error) {
        console.error(error);
        show(
          banner('E-RENDER-FAIL', {}, {
            details: errorDetails(error),
            actions: [retry, { label: 'Load Default preset', run: loadDefault }],
          }),
        );
        return null;
      }
      try {
        const wav = encodeWav(render.samples, sampleRate, bitDepth);
        downloadBlob(new Blob([wav], { type: 'audio/wav' }), fileName);
        const exported = banner('I-EXPORTED', { fileName, bytes: wav.byteLength, sampleRate, bitDepth });
        const warning =
          render.peak > CLIPPING_PEAK
            ? banner('W-CLIPPING', { overDb: 20 * Math.log10(render.peak) })
            : render.peak < SILENT_PEAK
              ? banner('W-SILENT', {})
              : null;
        if (warning) show(warning);
        // Spoken together, because a second announcement would cut off the first.
        show(exported, [exported, ...(warning ? [warning] : [])].map(spokenText).join(' '));
      } catch (error) {
        console.error(error);
        show(banner('E-EXPORT-FAIL', {}, { details: errorDetails(error), actions: [retry] }));
      }
      return null;
    } finally {
      set({ busy: false });
    }
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setOscillator,
    addOscillator,
    removeOscillator,
    setNoise,
    addLfo,
    removeModulator,
    setLfo,
    setFilterEnabled,
    setFilter,
    setDuration: (duration: number) => changePatch({ duration }),
    setFileName: (fileName: string) => set({ fileName }),
    commitFileName: () => set({ fileName: normaliseWavName(state.fileName, state.patch.name) }),
    setFieldError,
    loadDefault,
    exportWav,
    togglePlay,
    setAutoPlay,
    dismiss,
    reportUnexpected(error: unknown) {
      console.error(error);
      show(
        banner('E-UNEXPECTED', {}, {
          details: errorDetails(error),
          actions: [{ label: 'Reload page', run: () => location.reload() }],
        }),
      );
    },
  };
}

export type Store = ReturnType<typeof createStore>;
