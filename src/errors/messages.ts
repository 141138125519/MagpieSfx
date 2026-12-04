import type { Issue } from '../core/validate';
import { BANNER_SEVERITY, type AppError, type BannerCode } from './appError';

// All user-facing message text lives here, so it can be reviewed in one place.

type NoParams = Record<never, never>;

interface BannerParams {
  'E-AUDIO-INIT': NoParams;
  'E-AUDIO-BLOCKED': NoParams;
  'E-RENDER-FAIL': NoParams;
  'E-EXPORT-FAIL': NoParams;
  'E-UNEXPECTED': NoParams;
  'W-CLIPPING': { overDb: number };
  'W-SILENT': NoParams;
  'W-STORAGE': NoParams;
  'I-EXPORTED': { fileName: string; bytes: number; sampleRate: number; bitDepth: number };
  'I-PATCH-SAVED': { fileName: string };
  'I-MODULATORS-REMOVED': { count: number; label: string };
}

const BANNERS: { [C in BannerCode]: (p: BannerParams[C]) => { title: string; message: string } } = {
  'E-AUDIO-INIT': () => ({
    title: 'Audio not started',
    message: "Your browser couldn't start audio. Check that your sound output is working, then try again.",
  }),
  'E-AUDIO-BLOCKED': () => ({
    title: 'Playback blocked',
    message: 'Your browser blocked audio playback. Click Play again to allow it.',
  }),
  'E-RENDER-FAIL': () => ({
    title: 'Sound not created',
    message: "Couldn't create this sound. Try changing a setting or loading the Default preset.",
  }),
  // The MVP has no sample rate or bit depth controls, so this does not suggest lowering them.
  'E-EXPORT-FAIL': () => ({
    title: 'Export failed',
    message: "Couldn't save the WAV file. Try again.",
  }),
  // The MVP cannot save patch files, so this does not suggest saving one.
  'E-UNEXPECTED': () => ({
    title: 'Unexpected problem',
    message: 'Something went wrong. Your current sound is still here. Save a patch file to be safe, then reload the page.',
  }),
  'W-CLIPPING': ({ overDb }) => ({
    title: 'Sound is too loud',
    message: `This sound is too loud and will be distorted (peak ${overDb.toFixed(1)} dB over the limit). Lower the oscillator or noise levels.`,
  }),
  'W-SILENT': () => ({
    title: 'Sound is silent',
    message: 'This sound is silent. Check that an oscillator or the noise level is above zero.',
  }),
  'W-STORAGE': () => ({
    title: 'History not kept',
    message: "Your browser won't let MagpieSfx keep your sound history, so it will be lost when you close the tab. Use Save patch to keep a sound.",
  }),
  'I-EXPORTED': ({ fileName, bytes, sampleRate, bitDepth }) => ({
    title: 'Export complete',
    message: `Saved ${fileName} (${(bytes / 1024).toFixed(1)} KB, ${sampleRate} Hz, ${bitDepth}-bit).`,
  }),
  'I-PATCH-SAVED': ({ fileName }) => ({
    title: 'Patch saved',
    message: `Saved ${fileName}.`,
  }),
  'I-MODULATORS-REMOVED': ({ count, label }) => ({
    title: 'Modulators removed',
    message: `Removed ${count} ${count === 1 ? 'modulator' : 'modulators'} that controlled ${label}.`,
  }),
};

export function banner<C extends BannerCode>(
  code: C,
  params: BannerParams[C],
  extra: Pick<AppError, 'details' | 'actions'> = {},
): AppError {
  return { code, severity: BANNER_SEVERITY[code], ...BANNERS[code](params), ...extra };
}

export function fieldMessage({ code, params }: Issue): string {
  if (code === 'envelope-too-long') {
    return `Attack, decay and release add up to ${params.total} s, which is longer than the sound (${params.duration} s). Shorten them or lengthen the sound.`;
  }
  if (code === 'nyquist') {
    return `At ${params.sampleRate} Hz, ${params.field} must be below ${params.limit} Hz. Lower this value or choose a higher sample rate.`;
  }
  return `Enter a value between ${params.min} and ${params.max}${params.unit ? ` ${params.unit}` : ''}.`;
}

export const oscillatorAdded = (number: number) => `Oscillator ${number} added.`;
export const oscillatorRemoved = (number: number, left: number) => `Oscillator ${number} removed. ${left} left.`;
export const oscillatorLimit = (max: number) => `A sound can have at most ${max} oscillators.`;

export const modulatorAdded = (number: number, kind: string) => `Modulator ${number} added: ${kind}.`;
export const modulatorRemoved = (number: number, left: number) => `Modulator ${number} removed. ${left} left.`;
export const modulatorLimit = (max: number) => `A sound can have at most ${max} modulators.`;

export const effectAdded = (number: number, type: string) => `Effect ${number} added: ${type}.`;
export const effectRemoved = (number: number, left: number) => `Effect ${number} removed. ${left} left.`;
export const effectLimit = (max: number) => `A sound can have at most ${max} effects.`;
export const effectMoved = (number: number, up: boolean) =>
  `Effect ${number} moved ${up ? 'up' : 'down'}. It is now effect ${up ? number - 1 : number + 1}.`;
export const effectCannotMove = (up: boolean) => (up ? 'This effect is already first.' : 'This effect is already last.');

export const envelopeNoTarget = 'Every setting already has an envelope. Remove one to add another.';

export const filterSwitched = (on: boolean) => (on ? 'Filter on.' : 'Filter off.');

export const fieldsToFix = (count: number) =>
  `${count} ${count === 1 ? 'field needs' : 'fields need'} fixing before you can play or export.`;

export const FIX_FIELDS_FIRST = 'Fix the highlighted fields first.';

export const SOUND_RANDOMISED = 'Sound randomised.';

export const LOADED_DEFAULT = 'Loaded the Default preset.';

export const loadedEntry = (label: string) => `Loaded ${label}.`;

export const BROWSER_UNSUPPORTED = {
  message: 'MagpieSfx needs a current version of Chrome or Firefox on a desktop computer to make and save sounds.',
  browsers: ['Google Chrome (current version, desktop)', 'Mozilla Firefox (current version, desktop)'],
};
