import { defaultWavName, normaliseWavName } from '../core/slug';
import type { Patch, Waveform } from '../core/types';
import type { AppError } from '../errors/appError';
import { banner, FIX_FIELDS_FIRST } from '../errors/messages';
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
  /** Text for the screen reader live regions. */
  announcement: { id: number; text: string; urgent: boolean };
}

/** Full scale plus a little room for rounding error (spec section 9.4). */
const CLIPPING_PEAK = 1.0001;
const MAX_BANNERS = 3;
const BANNER_SECONDS = 6;
/** Page order, used to find the first invalid field. */
export const FIELD_ORDER: FieldName[] = ['frequency', 'duration'];

const errorDetails = (error: unknown) => [error instanceof Error ? `${error.name}: ${error.message}` : String(error)];

export function createStore() {
  const patch = loadDefaultPreset();
  let state: State = {
    patch,
    revision: 0,
    fileName: defaultWavName(patch.name),
    fieldErrors: {},
    banners: [],
    busy: false,
    announcement: { id: 0, text: '', urgent: false },
  };
  const listeners = new Set<() => void>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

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
    set({ patch: { ...state.patch, oscillators: [{ ...first, ...change }, ...rest] } });
  }

  function loadDefault() {
    const next = loadDefaultPreset();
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
    const invalid = FIELD_ORDER.find((f) => state.fieldErrors[f] !== undefined);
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
    setDuration: (duration: number) => set({ patch: { ...state.patch, duration } }),
    setFileName: (fileName: string) => set({ fileName }),
    commitFileName: () => set({ fileName: normaliseWavName(state.fileName, state.patch.name) }),
    setFieldError,
    loadDefault,
    exportWav,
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
