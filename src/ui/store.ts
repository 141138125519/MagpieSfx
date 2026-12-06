import { DEFAULTS } from '../core/defaults';
import { MAX_EFFECTS, MAX_MODULATORS, MAX_OSCILLATORS } from '../core/limits';
import { defaultWavName, normaliseWavName } from '../core/slug';
import { envelopeTargets, isAmplitude, targetLabel, targetsFor, withoutFilter, withoutOscillator, type Pruned } from '../core/targets';
import type { Effect, EffectType, Envelope, Lfo, Oscillator, Patch } from '../core/types';
import { checkEnvelopeTiming, checkFrequency, EFFECT_FIELDS } from '../core/validate';
import type { AppError } from '../errors/appError';
import {
  banner,
  effectAdded,
  effectCannotMove,
  effectLimit,
  effectMoved,
  effectRemoved,
  filterSwitched,
  envelopeNoTarget,
  fieldMessage,
  fieldsToFix,
  FIX_FIELDS_FIRST,
  issueMessage,
  problemsTitle,
  SOUND_RANDOMISED,
  LOADED_DEFAULT,
  loadedEntry,
  modulatorAdded,
  modulatorLimit,
  modulatorRemoved,
  oscillatorAdded,
  oscillatorLimit,
  oscillatorRemoved,
} from '../errors/messages';
import {
  EMPTY_DIAGNOSTICS,
  snapshotJson,
  withExport,
  withLiveContext,
  withPlay,
  withRender,
  type Diagnostics,
  type RenderKind,
} from '../diagnostics/diagnostics';
import {
  AudioBlockedError,
  AudioInitError,
  LivePlayer,
  LOOKAHEAD_SECONDS,
  type LiveInfo,
  type PlayRequest,
  type RenderedSound,
} from '../engine/live';
import { CLIPPING_PEAK, SILENT_PEAK } from '../engine/columns';
import { renderOffline, type RenderResult } from '../engine/offline';
import { randomisePatch } from '../engine/randomise';
import { downloadBlob } from '../export/download';
import { encodeWav, quantise } from '../export/wav';
import { loadDefaultPreset } from '../presets';
import { createHistory, historyLabel, type History, type HistoryEntry } from '../storage/history';
import { nameFromFileName, patchFileName, readPatchFile, serialisePatch } from '../storage/patchFile';

/** The id of a number box on the page. */
export type FieldName = string;

export const oscillatorField = (id: number, field: 'waveform' | 'frequency' | 'detune' | 'gain') => `osc-${id}-${field}`;

type ModulatorFieldName = 'target' | 'waveform' | 'rate' | 'depth' | 'attack' | 'decay' | 'sustain' | 'release' | 'timing';

/** `timing` is the envelope card's own error, about its three times together. */
export const modulatorField = (id: number, field: ModulatorFieldName) => `mod-${id}-${field}`;

/** The id of an effect card's field, such as `fx-3-mix`. */
export const effectField = (id: number, field: string) => `fx-${id}-${field}`;

/** An effect's number fields, in page order. */
export const effectFields = (type: EffectType) => Object.keys(EFFECT_FIELDS[type]);

/** The last background render, drawn as the waveform (spec section 5.3). */
export interface Display {
  samples: Float32Array;
  peak: number;
  sampleRate: number;
  /** The patch it was rendered from. */
  patch: Patch;
}

export interface State {
  patch: Patch;
  /** The session's History, newest first (spec section 7.1). */
  history: readonly HistoryEntry[];
  /** Null until the first render finishes. Out of date while any field is invalid. */
  display: Display | null;
  /** One per oscillator, so a card keeps its typed text and errors when another is removed. Not saved. */
  oscillatorIds: number[];
  /** One per modulator, for the same reason. Not saved. */
  modulatorIds: number[];
  /** One per effect, for the same reason. Not saved. */
  effectIds: number[];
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
  /** The depth each envelope had before it was moved to a volume, to restore later. Not saved. */
  envelopeDepths: Record<number, number>;
  /** Text for the screen reader live regions. */
  announcement: { id: number; text: string; urgent: boolean };
  /** The problems dialog (E-PATCH-INVALID), while it is open. */
  problems: Problems | null;
  /** Timings for the Diagnostics panel (FR-15). In memory only. */
  diagnostics: Diagnostics;
}

/**
 * What the store needs from the player. `play` resolves false if the sound
 * was stopped before it was scheduled; `info` gives the audio device's details.
 */
export interface Player {
  play(request: PlayRequest, onEnded: () => void): Promise<boolean | void>;
  stop(): void;
  info?(): LiveInfo | null;
}

export interface Problems {
  title: string;
  items: { path: string; message: string }[];
}

/** The banners a patch file load can show, cleared when another load starts. */
const FILE_CODES = [
  'E-FILE-TOO-LARGE',
  'E-FILE-READ',
  'E-PATCH-INVALID-JSON',
  'E-PATCH-VERSION-NEWER',
  'E-PATCH-MIGRATE',
  'W-PATCH-UNKNOWN-FIELDS',
  'I-PATCH-LOADED',
];

const MAX_BANNERS = 3;
const BANNER_SECONDS = 6;
/** How long after the last change the background render starts (spec section 5.3). */
const RENDER_DELAY_MS = 150;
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
    ...state.modulatorIds.flatMap((id, i) =>
      state.patch.modulation[i]?.source === 'envelope'
        ? (['attack', 'decay', 'sustain', 'release', 'depth', 'timing'] as const).map((f) => modulatorField(id, f))
        : [modulatorField(id, 'rate'), modulatorField(id, 'depth')],
    ),
    ...state.effectIds.flatMap((id, i) => {
      const effect = state.patch.effects[i];
      return effect ? effectFields(effect.type).map((f) => effectField(id, f)) : [];
    }),
    'duration',
  ];
}

/**
 * The errors worked out from the patch rather than typed in a field (D-13):
 * envelopes longer than the sound, and frequencies or a filter cutoff at or
 * above half the sample rate (D-48). A change to the duration or the sample
 * rate flags or clears them by itself.
 */
function patchErrors(state: State): Record<FieldName, string> {
  const { patch } = state;
  const { sampleRate } = patch.export;
  const errors: Record<FieldName, string> = {};
  patch.oscillators.forEach((osc, i) => {
    const issue = checkFrequency(osc.frequency, sampleRate);
    if (issue) errors[oscillatorField(state.oscillatorIds[i]!, 'frequency')] = fieldMessage(issue);
  });
  const cutoff = patch.filter && checkFrequency(patch.filter.frequency, sampleRate, '$.filter.frequency', 'cutoff');
  if (cutoff) errors['filter-frequency'] = fieldMessage(cutoff);
  patch.modulation.forEach((m, i) => {
    const issue = m.source === 'envelope' && checkEnvelopeTiming(m, patch.duration);
    if (issue) errors[modulatorField(state.modulatorIds[i]!, 'timing')] = fieldMessage(issue);
  });
  return errors;
}

/** Every error on the page. What was typed in a field comes first. */
export function pageErrors(state: State): Record<FieldName, string> {
  return { ...patchErrors(state), ...state.fieldErrors };
}

const patchErrorCount = (state: State) => Object.keys(patchErrors(state)).length;

/**
 * How many fields need fixing, shown while an edit has made another field
 * invalid (D-13, spec section 9.2), because that field may be out of view.
 * Null when there is no such error.
 */
export function fixCount(state: State): number | null {
  return patchErrorCount(state) > 0 ? Object.keys(pageErrors(state)).length : null;
}

/** Shrinks a new envelope's times to fit a short sound, never past it. */
function fitted(envelope: Envelope, duration: number): Envelope {
  const { attack, decay, release } = envelope;
  const scale = duration / (attack + decay + release);
  if (scale >= 1) return envelope;
  const shrink = (t: number) => Math.floor(t * scale * 1000) / 1000;
  return { ...envelope, attack: shrink(attack), decay: shrink(decay), release: shrink(release) };
}

const spokenText = ({ severity, message }: AppError) => `${severity === 'success' ? '' : `${severity}: `}${message}`;

const errorDetails = (error: unknown) => [error instanceof Error ? `${error.name}: ${error.message}` : String(error)];

/** The warning a render's peak calls for, if any. */
function peakWarning(peak: number): AppError | null {
  if (peak > CLIPPING_PEAK) return banner('W-CLIPPING', { overDb: 20 * Math.log10(peak) });
  if (peak < SILENT_PEAK) return banner('W-SILENT', {});
  return null;
}

/**
 * `render` makes the waveform. It reads `renderOffline` on each call so
 * tests can replace it. `makeHistory` gets the function that shows
 * W-STORAGE; by default History is kept in memory only.
 */
export function createStore(
  player: Player = new LivePlayer(),
  render: (patch: Patch) => Promise<RenderResult> = (p) => renderOffline(p),
  makeHistory: (onUnavailable: () => void) => History = () => createHistory({ storage: null }),
) {
  let nextId = 1;
  const newIds = (list: unknown[]) => list.map(() => nextId++);

  const patch = loadDefaultPreset();
  let state: State = {
    patch,
    history: [],
    display: null,
    oscillatorIds: newIds(patch.oscillators),
    modulatorIds: newIds(patch.modulation),
    effectIds: newIds(patch.effects),
    lastFilter: { ...DEFAULTS.addedFilter },
    envelopeDepths: {},
    revision: 0,
    fileName: defaultWavName(patch.name),
    fieldErrors: {},
    banners: [],
    busy: false,
    playing: false,
    autoPlay: false,
    announcement: { id: 0, text: '', urgent: false },
    problems: null,
    diagnostics: EMPTY_DIAGNOSTICS,
  };
  const listeners = new Set<() => void>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let renderTimer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up with each render, so a slower, older one is thrown away. */
  let renderToken = 0;
  /** Auto-play is waiting for the next render. */
  let playAfterRender = false;
  /** The peak warning from the last render, so it is only spoken when it first appears (D-34). */
  let lastPeakWarning: string | null = null;

  function set(change: Partial<State>) {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  }

  const history = makeHistory(() => show(banner('W-STORAGE', {})));
  state = { ...state, history: [...history.entries()] };
  history.start();

  /** Adds the current sound to History, unless it is already the newest entry (D-39). */
  function remember() {
    if (history.add(state.patch)) set({ history: [...history.entries()] });
  }

  function recordRender(kind: RenderKind, result: RenderResult) {
    set({ diagnostics: withRender(state.diagnostics, kind, result) });
  }

  function announce(text: string, urgent: boolean) {
    set({ announcement: { id: state.announcement.id + 1, text, urgent } });
  }

  function dismiss(code: string) {
    clearTimeout(timers.get(code));
    timers.delete(code);
    set({ banners: state.banners.filter((b) => b.code !== code) });
  }

  /** `spoken` replaces the usual screen reader text. Null says nothing, for a banner spoken with another. */
  function show(error: AppError, spoken?: string | null) {
    clearTimeout(timers.get(error.code));
    const others = state.banners.filter((b) => b.code !== error.code);
    set({ banners: [error, ...others].slice(0, MAX_BANNERS) });
    if (spoken !== null) announce(spoken ?? spokenText(error), error.severity === 'error');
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
    // The waveform was left out of date while the field was invalid.
    if (message === null && state.display?.patch !== state.patch) scheduleRender();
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

  /** Returns the new envelope's id, or null if there is no room or every target has one. */
  function addEnvelope(): number | null {
    const { modulation } = state.patch;
    if (modulation.length >= MAX_MODULATORS) {
      announce(modulatorLimit(MAX_MODULATORS), false);
      return null;
    }
    const taken = envelopeTargets(modulation);
    const free = targetsFor(state.patch).filter((t) => !taken.has(t));
    if (free.length === 0) {
      announce(envelopeNoTarget, false);
      return null;
    }
    const target = free.includes(DEFAULTS.addedEnvelope.target) ? DEFAULTS.addedEnvelope.target : free[0]!;
    const id = nextId++;
    const envelope = fitted({ ...DEFAULTS.addedEnvelope, target }, state.patch.duration);
    changePatch({ modulation: [...modulation, envelope] }, { modulatorIds: [...state.modulatorIds, id] });
    announce(modulatorAdded(modulation.length + 1, 'envelope'), false);
    return id;
  }

  function setEnvelope(id: number, change: Partial<Omit<Envelope, 'source' | 'target'>>) {
    const index = state.modulatorIds.indexOf(id);
    changePatch({
      modulation: state.patch.modulation.map((m, i) => (i === index && m.source === 'envelope' ? { ...m, ...change } : m)),
    });
  }

  /**
   * Moving an envelope to a volume sets its depth to 1 and keeps the old
   * depth, which comes back when it moves to a pitch or cutoff (spec section 8.2).
   * A target that already has an envelope is refused.
   */
  function setModulatorTarget(id: number, target: string) {
    const index = state.modulatorIds.indexOf(id);
    const modulator = state.patch.modulation[index];
    if (!modulator) return;
    if (modulator.source === 'lfo') {
      setLfo(id, { target });
      return;
    }
    if (envelopeTargets(state.patch.modulation, index).has(target)) return;
    const wasVolume = isAmplitude(modulator.target);
    const toVolume = isAmplitude(target);
    let depth = modulator.depth;
    const envelopeDepths = { ...state.envelopeDepths };
    const fieldErrors = { ...state.fieldErrors };
    if (toVolume && !wasVolume) {
      envelopeDepths[id] = depth;
      depth = 1;
      // The depth box is hidden, so an error there could not be fixed.
      delete fieldErrors[modulatorField(id, 'depth')];
    } else if (!toVolume && wasVolume) {
      depth = envelopeDepths[id] ?? DEFAULTS.envelopeDepth;
    }
    changePatch(
      { modulation: state.patch.modulation.map((m, i) => (i === index ? { ...modulator, target, depth } : m)) },
      { envelopeDepths, fieldErrors },
    );
  }

  /** Returns the new effect's id, or null if there is no room. */
  function addEffect(type: EffectType): number | null {
    const { effects } = state.patch;
    if (effects.length >= MAX_EFFECTS) {
      announce(effectLimit(MAX_EFFECTS), false);
      return null;
    }
    const id = nextId++;
    changePatch({ effects: [...effects, { ...DEFAULTS.addedEffects[type] }] }, { effectIds: [...state.effectIds, id] });
    announce(effectAdded(effects.length + 1, type), false);
    return id;
  }

  /** Returns the id of the effect that should get focus, or null if none are left. */
  function removeEffect(id: number): number | null {
    const index = state.effectIds.indexOf(id);
    if (index < 0) return null;
    const effectIds = state.effectIds.filter((other) => other !== id);
    const prefix = effectField(id, '');
    const fieldErrors = Object.fromEntries(Object.entries(state.fieldErrors).filter(([f]) => !f.startsWith(prefix)));
    changePatch({ effects: state.patch.effects.filter((_, i) => i !== index) }, { effectIds, fieldErrors });
    announce(effectRemoved(index + 1, effectIds.length), false);
    return effectIds[Math.min(index, effectIds.length - 1)] ?? null;
  }

  /** Moves an effect one place earlier (-1) or later (+1) in the processing order. */
  function moveEffect(id: number, by: -1 | 1) {
    const index = state.effectIds.indexOf(id);
    const to = index + by;
    if (index < 0) return;
    if (to < 0 || to >= state.effectIds.length) {
      announce(effectCannotMove(by < 0), false);
      return;
    }
    const swap = <T>(list: T[]) => list.map((item, i) => (i === index ? list[to]! : i === to ? list[index]! : item));
    changePatch({ effects: swap(state.patch.effects) }, { effectIds: swap(state.effectIds) });
    announce(effectMoved(index + 1, by < 0), false);
  }

  function setEffect(id: number, change: Partial<Record<string, number>>) {
    const index = state.effectIds.indexOf(id);
    changePatch({
      effects: state.patch.effects.map((e, i) => (i === index ? ({ ...e, ...change } as Effect) : e)),
    });
  }

  function setLfo(id: number, change: Partial<Omit<Lfo, 'source'>>) {
    const index = state.modulatorIds.indexOf(id);
    changePatch({
      modulation: state.patch.modulation.map((m, i) => (i === index && m.source === 'lfo' ? { ...m, ...change } : m)),
    });
  }

  /** A shorter sound can make envelopes too long, so new problems are announced. */
  /** Changes the patch, and says how many fields need fixing if that flags more of them (D-13). */
  function changeAndCount(change: Partial<Patch>) {
    const before = patchErrorCount(state);
    changePatch(change);
    if (patchErrorCount(state) > before) announce(fieldsToFix(Object.keys(pageErrors(state)).length), false);
  }

  function setDuration(duration: number) {
    changeAndCount({ duration });
  }

  /** The sample rate and bit depth (FR-13). A lower rate can flag frequencies (D-48). */
  function setExport(change: Partial<Patch['export']>) {
    changeAndCount({ export: { ...state.patch.export, ...change } });
  }

  /** `also` is for state that has to change at the same moment as the patch. */
  function changePatch(change: Partial<Patch>, also: Partial<State> = {}) {
    replacePatch({ ...state.patch, ...change }, also);
  }

  function replacePatch(patch: Patch, also: Partial<State> = {}) {
    // Leaving a field also sends its value, so check that something really changed.
    const changed = JSON.stringify(patch) !== JSON.stringify(state.patch);
    set({ ...also, patch });
    if (!changed) return;
    if (state.autoPlay) playAfterRender = true;
    scheduleRender();
  }

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => void refresh(), RENDER_DELAY_MS);
  }

  /**
   * Renders the waveform now, unless a field is invalid, in which case the
   * last one stays, shown as out of date. Auto-play waits for this (spec section 5.3).
   */
  async function refresh(): Promise<void> {
    clearTimeout(renderTimer);
    if (firstInvalid()) {
      playAfterRender = false;
      return;
    }
    const token = ++renderToken;
    const { patch } = state;
    let result: RenderResult;
    try {
      result = await render(patch);
    } catch (error) {
      if (token !== renderToken) return;
      console.error(error);
      playAfterRender = false;
      show(
        banner('E-RENDER-FAIL', {}, {
          details: errorDetails(error),
          actions: [{ label: 'Retry', run: () => void refresh() }, { label: 'Load Default preset', run: loadDefault }],
        }),
      );
      return;
    }
    recordRender('waveform', result);
    if (token !== renderToken) return;
    showRender(patch, result);
    if (playAfterRender && state.autoPlay && !firstInvalid()) void play();
    playAfterRender = false;
  }

  /** Puts a render on the waveform display, with its peak warning. */
  function showRender(patch: Patch, result: RenderResult) {
    dismiss('E-RENDER-FAIL');
    set({ display: { samples: result.samples, peak: result.peak, sampleRate: patch.export.sampleRate, patch } });
    showPeakWarning(peakWarning(result.peak));
  }

  /**
   * The sound Play plays, rounded to the bit depth (D-46). It reuses the
   * waveform's render when that is up to date. Otherwise it renders at once,
   * instead of waiting for the background render, and shows the result.
   */
  async function soundFor(patch: Patch): Promise<RenderedSound> {
    const { sampleRate, bitDepth } = patch.export;
    let samples: Float32Array;
    if (state.display?.patch === patch) samples = state.display.samples;
    else {
      clearTimeout(renderTimer);
      const token = ++renderToken;
      const result = await render(patch);
      recordRender('play', result);
      if (token === renderToken && state.patch === patch) showRender(patch, result);
      samples = result.samples;
    }
    return { samples: quantise(samples, bitDepth), sampleRate };
  }

  /**
   * Shows or clears W-CLIPPING and W-SILENT as the sound changes. A warning
   * is spoken when it first appears; after that its figure is updated
   * quietly, and once dismissed it stays away until the problem goes and comes back (D-34).
   */
  function showPeakWarning(warning: AppError | null) {
    const code = warning?.code ?? null;
    ['W-CLIPPING', 'W-SILENT'].filter((c) => c !== code).forEach(dismiss);
    if (warning && code !== lastPeakWarning) show(warning);
    else if (warning) set({ banners: state.banners.map((b) => (b.code === code ? warning : b)) });
    lastPeakWarning = code;
  }

  function setAutoPlay(autoPlay: boolean) {
    playAfterRender = false;
    set({ autoPlay });
  }

  /** A card's timing error sends focus to its Attack box. */
  const firstInvalid = () => {
    const errors = pageErrors(state);
    return fieldOrder(state)
      .find((f) => errors[f] !== undefined)
      ?.replace(/-timing$/, '-attack');
  };

  async function play(): Promise<void> {
    playAfterRender = false;
    ['E-AUDIO-INIT', 'E-AUDIO-BLOCKED', 'E-RENDER-FAIL'].forEach(dismiss);
    set({ playing: true });
    const started = performance.now();
    try {
      const { patch } = state;
      const reused = state.display?.patch === patch;
      const sound = soundFor(patch);
      // The player may fail, or wait for audio to start, before it looks at the sound,
      // so a failed render must not count as unhandled. The player still sees it.
      sound.catch(() => {});
      const scheduled = await player.play({ patch, sound }, () => set({ playing: false }));
      if (scheduled !== false) {
        // The sound starts this far after it is scheduled.
        const delayMs = performance.now() - started + LOOKAHEAD_SECONDS * 1000;
        let diagnostics = withPlay(state.diagnostics, delayMs, reused);
        const info = player.info?.();
        if (info) diagnostics = withLiveContext(diagnostics, info);
        set({ diagnostics });
      }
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
    playAfterRender = false;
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
    remember();
    void play();
    return null;
  }

  /**
   * Replaces the whole sound: stops it, gives every card a new id, clears
   * field errors and renders at once. Auto-play plays it after the render
   * (D-37, D-41). Callers add the old sound to History first.
   */
  function loadPatch(next: Patch, spoken: string, also: Partial<State> = {}) {
    stop();
    set({
      ...also,
      patch: next,
      oscillatorIds: newIds(next.oscillators),
      modulatorIds: newIds(next.modulation),
      effectIds: newIds(next.effects),
      lastFilter: next.filter ? { ...next.filter } : { ...DEFAULTS.addedFilter },
      envelopeDepths: {},
      revision: state.revision + 1,
      fieldErrors: {},
    });
    playAfterRender = state.autoPlay;
    announce(spoken, false);
    void refresh();
  }

  function loadDefault() {
    remember();
    const next = loadDefaultPreset();
    lastPeakWarning = null;
    loadPatch(next, LOADED_DEFAULT, { fileName: defaultWavName(next.name), banners: [] });
  }

  /**
   * Loads a History entry, after adding the current sound. An entry that
   * fails its check is removed without a message (spec section 7.1).
   * Returns whether it loaded.
   */
  function loadHistory(id: string): boolean {
    const entry = state.history.find((e) => e.id === id);
    if (!entry) return false;
    const next = history.take(id);
    if (!next) {
      set({ history: [...history.entries()] });
      return false;
    }
    remember();
    loadPatch(next, loadedEntry(historyLabel(entry)), { fileName: defaultWavName(next.name) });
    return true;
  }

  /**
   * Replaces the sound with a random one (spec section 5.4), after adding
   * the current sound to History. Like Load Default it also works while a
   * field is invalid.
   */
  function randomise(seed = crypto.getRandomValues(new Uint32Array(1))[0]!) {
    remember();
    loadPatch(randomisePatch(state.patch, seed), SOUND_RANDOMISED);
  }

  /**
   * Tidies the File name, which also names the sound (D-43). The name is
   * kept when the box still holds the name's default file name, and
   * renaming doesn't render or play, because the sound hasn't changed.
   */
  function commitFileName() {
    const { patch: current } = state;
    const fileName = normaliseWavName(state.fileName, current.name);
    const name = fileName === defaultWavName(current.name) ? current.name : (nameFromFileName(fileName) ?? current.name);
    set({ fileName, patch: name === current.name ? current : { ...current, name } });
  }

  /** Downloads the sound as a patch file (D-44). Returns the first invalid field, which should get focus, or null. */
  function savePatch(): FieldName | null {
    const invalid = firstInvalid();
    if (invalid) {
      announce(FIX_FIELDS_FIRST, true);
      return invalid;
    }
    commitFileName();
    remember();
    const fileName = patchFileName(state.fileName);
    downloadBlob(new Blob([serialisePatch(state.patch, __APP_VERSION__)], { type: 'application/json' }), fileName);
    show(banner('I-PATCH-SAVED', { fileName }));
    return null;
  }

  /**
   * Loads a patch file (spec section 7.2, D-45). Each step that fails shows
   * its own banner, or the problems dialog, and leaves the sound and History
   * as they were. `choose` opens the file picker, for "Choose another file".
   * Works while a field is invalid, like the other loads. Returns whether it loaded.
   */
  async function loadPatchFile(file: File, choose: () => void): Promise<boolean> {
    FILE_CODES.forEach(dismiss);
    const result = await readPatchFile(file);
    const chooseAnother = { label: 'Choose another file', run: choose };
    if (!result.ok) {
      console.error(result);
      switch (result.code) {
        case 'E-FILE-TOO-LARGE':
          show(banner(result.code, {}, { actions: [chooseAnother] }));
          break;
        case 'E-FILE-READ': {
          const retry = { label: 'Retry', run: () => void loadPatchFile(file, choose) };
          show(banner(result.code, {}, { details: errorDetails(result.error), actions: [retry] }));
          break;
        }
        case 'E-PATCH-INVALID-JSON':
        case 'E-PATCH-MIGRATE':
          show(banner(result.code, {}, { details: errorDetails(result.error), actions: [chooseAnother] }));
          break;
        case 'E-PATCH-VERSION-NEWER':
          show(banner(result.code, { version: result.version }, { actions: [{ label: 'Reload page', run: () => location.reload() }] }));
          break;
        case 'E-PATCH-INVALID':
          set({
            problems: {
              title: problemsTitle(result.issues.length),
              items: result.issues.map((issue) => ({ path: issue.path, message: issueMessage(issue, result.raw) })),
            },
          });
          break;
      }
      return false;
    }
    const { patch: next, ignored } = result;
    remember();
    const loaded = banner('I-PATCH-LOADED', { name: next.name });
    const warning = ignored.length > 0 ? banner('W-PATCH-UNKNOWN-FIELDS', { paths: ignored }) : null;
    // Spoken together, because a second announcement would cut off the first.
    loadPatch(next, [loaded, ...(warning ? [warning] : [])].map(spokenText).join(' '), { fileName: defaultWavName(next.name) });
    if (warning) show(warning, null);
    show(loaded, null);
    return true;
  }

  /** Returns the first invalid field, which should get focus, or null once the export has been tried. */
  async function exportWav(): Promise<FieldName | null> {
    const invalid = firstInvalid();
    if (invalid) {
      announce(FIX_FIELDS_FIRST, true);
      return invalid;
    }
    if (state.busy) return null;
    commitFileName();
    remember();

    const { patch: current, fileName } = state;
    const { sampleRate, bitDepth } = current.export;
    const retry = { label: 'Retry', run: () => void exportWav() };
    ['E-RENDER-FAIL', 'E-EXPORT-FAIL', 'W-CLIPPING', 'W-SILENT'].forEach(dismiss);
    set({ busy: true, fileName });
    try {
      let rendered: RenderResult;
      try {
        rendered = await renderOffline(current);
        recordRender('export', rendered);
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
        const encodeStarted = performance.now();
        const wav = encodeWav(rendered.samples, sampleRate, bitDepth);
        const encodeMs = performance.now() - encodeStarted;
        set({
          diagnostics: withExport(state.diagnostics, {
            renderMs: rendered.renderMs,
            encodeMs,
            bytes: wav.byteLength,
            sampleRate,
            bitDepth,
          }),
        });
        downloadBlob(new Blob([wav], { type: 'audio/wav' }), fileName);
        const exported = banner('I-EXPORTED', { fileName, bytes: wav.byteLength, sampleRate, bitDepth });
        const warning = peakWarning(rendered.peak);
        lastPeakWarning = warning?.code ?? null;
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
    addEnvelope,
    setEnvelope,
    setModulatorTarget,
    addEffect,
    removeEffect,
    moveEffect,
    setEffect,
    setFilterEnabled,
    setFilter,
    setDuration,
    setExport,
    setFileName: (fileName: string) => set({ fileName }),
    commitFileName,
    savePatch,
    loadPatchFile,
    closeProblems: () => set({ problems: null }),
    setFieldError,
    loadDefault,
    loadHistory,
    randomise,
    refresh,
    exportWav,
    togglePlay,
    setAutoPlay,
    dismiss,
    announce,
    /** Copy as JSON's text (spec section 10). */
    diagnosticsJson: () => snapshotJson(state.diagnostics, `MagpieSfx ${__APP_VERSION__}`, navigator.userAgent),
    reportUnexpected(error: unknown) {
      console.error(error);
      show(
        banner('E-UNEXPECTED', {}, {
          details: errorDetails(error),
          actions: [
            { label: 'Save patch', run: () => void savePatch() },
            { label: 'Reload page', run: () => location.reload() },
          ],
        }),
      );
    },
  };
}

export type Store = ReturnType<typeof createStore>;
