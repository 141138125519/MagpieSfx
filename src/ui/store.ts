import { defaultWavName, normaliseWavName } from '../core/slug';
import type { Patch, Waveform } from '../core/types';
import type { AppError } from '../errors/appError';
import { banner, FIX_FIELDS_FIRST } from '../errors/messages';
import { AudioBlockedError, AudioInitError, LivePlayer } from '../engine/live';
import { renderOffline, type RenderResult } from '../engine/offline';
import { downloadBlob } from '../export/download';
import { encodeWav } from '../export/wav';
import { loadDefaultPreset } from '../presets';

export type FieldName = 'frequency' | 'duration';

export interface State {
  patch: Patch;
  /** Goes up when a whole patch is loaded, so fields drop any half-typed text. */
  revision: number;
  fileName: string;
  fieldErrors: Partial<Record<FieldName, string>>;
  banners: AppError[];
  busy: boolean;
  playing: boolean;
  autoPlay: boolean;
  /** Text for the screen reader live regions. */
  announcement: { id: number; text: string; urgent: boolean };
}

/** Full scale plus a little room for rounding error (spec section 9.4). */
const CLIPPING_PEAK = 1.0001;
const MAX_BANNERS = 3;
const BANNER_SECONDS = 6;
const AUTO_PLAY_DELAY_MS = 150;
/** Page order, used to find the first invalid field. */
export const FIELD_ORDER: FieldName[] = ['frequency', 'duration'];

const errorDetails = (error: unknown) => [error instanceof Error ? `${error.name}: ${error.message}` : String(error)];

export function createStore(player: Pick<LivePlayer, 'play' | 'stop'> = new LivePlayer()) {
  const patch = loadDefaultPreset();
  let state: State = {
    patch,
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

  function show(error: AppError) {
    clearTimeout(timers.get(error.code));
    const others = state.banners.filter((b) => b.code !== error.code);
    set({ banners: [error, ...others].slice(0, MAX_BANNERS) });
    announce(`${error.severity === 'success' ? '' : `${error.severity}: `}${error.message}`, error.severity === 'error');
    if (error.severity === 'success' || error.severity === 'info') {
      timers.set(
        error.code,
        setTimeout(() => dismiss(error.code), BANNER_SECONDS * 1000),
      );
    }
  }

  function setFieldError(field: FieldName, message: string | null) {
    const fieldErrors = { ...state.fieldErrors };
    if (message === null) delete fieldErrors[field];
    else fieldErrors[field] = message;
    set({ fieldErrors });
  }

  function setOscillator(change: Partial<{ waveform: Waveform; frequency: number }>) {
    const [first, ...rest] = state.patch.oscillators;
    if (!first) return;
    changePatch({ oscillators: [{ ...first, ...change }, ...rest] });
  }

  function changePatch(change: Partial<Patch>) {
    const patch = { ...state.patch, ...change };
    // Leaving a field also sends its value, so check that something really changed.
    const changed = JSON.stringify(patch) !== JSON.stringify(state.patch);
    set({ patch });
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

  const firstInvalid = () => FIELD_ORDER.find((f) => state.fieldErrors[f] !== undefined);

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
    ['E-RENDER-FAIL', 'E-EXPORT-FAIL', 'W-CLIPPING'].forEach(dismiss);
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
        if (render.peak > CLIPPING_PEAK) show(banner('W-CLIPPING', { overDb: 20 * Math.log10(render.peak) }));
        show(banner('I-EXPORTED', { fileName, bytes: wav.byteLength, sampleRate, bitDepth }));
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
    setWaveform: (waveform: Waveform) => setOscillator({ waveform }),
    setFrequency: (frequency: number) => setOscillator({ frequency }),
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
