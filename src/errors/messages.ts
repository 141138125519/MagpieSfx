import { targetLabel } from '../core/targets';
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
  'E-FILE-TOO-LARGE': NoParams;
  'E-FILE-READ': NoParams;
  'E-PATCH-INVALID-JSON': NoParams;
  'E-PATCH-VERSION-NEWER': { version: number };
  'E-PATCH-MIGRATE': NoParams;
  'W-CLIPPING': { overDb: number };
  'W-SILENT': NoParams;
  'W-STORAGE': NoParams;
  'W-PATCH-UNKNOWN-FIELDS': { paths: string[] };
  'I-EXPORTED': { fileName: string; bytes: number; sampleRate: number; bitDepth: number };
  'I-PATCH-SAVED': { fileName: string };
  'I-PATCH-LOADED': { name: string };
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
  'E-UNEXPECTED': () => ({
    title: 'Unexpected problem',
    message: 'Something went wrong. Your current sound is still here. Save a patch file to be safe, then reload the page.',
  }),
  'E-FILE-TOO-LARGE': () => ({
    title: 'File too big',
    message: 'That file is too big to be a patch file (limit 256 KB).',
  }),
  'E-FILE-READ': () => ({
    title: 'File not read',
    message: "Couldn't read that file. Check that you can open it and try again.",
  }),
  'E-PATCH-INVALID-JSON': () => ({
    title: 'Not a patch file',
    message: "That file isn't a valid patch: it isn't well-formed JSON.",
  }),
  'E-PATCH-VERSION-NEWER': ({ version }) => ({
    title: 'Patch from a newer version',
    message: `This patch was saved by a newer version of MagpieSfx (format ${version}). This version understands format 1. Reload the page to get the latest version.`,
  }),
  'E-PATCH-MIGRATE': () => ({
    title: 'Patch not upgraded',
    message: "This older patch couldn't be upgraded to the current format.",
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
  'W-PATCH-UNKNOWN-FIELDS': ({ paths }) => ({
    title: 'Some settings ignored',
    message: `Loaded the patch, but ignored settings this version doesn't know: ${ignoredList(paths)}.`,
  }),
  'I-PATCH-SAVED': ({ fileName }) => ({
    title: 'Patch saved',
    message: `Saved ${fileName}.`,
  }),
  'I-PATCH-LOADED': ({ name }) => ({
    title: 'Patch loaded',
    message: `Loaded ${name}.`,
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

/** "a, b or c". */
const orList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`);

/** The ignored fields, without the "$." in front, and at most 5 of them. */
function ignoredList(paths: string[]): string {
  const shown = paths.slice(0, 5).map((p) => p.replace(/^\$\./, ''));
  return paths.length > 5 ? `${shown.join(', ')} and ${paths.length - 5} more` : shown.join(', ');
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const TOP_FIELDS: Record<string, string> = {
  schemaVersion: 'Schema version',
  name: 'Name',
  appVersion: 'App version',
  seed: 'Seed',
  duration: 'Duration',
  export: 'Export settings',
  oscillators: 'Oscillators',
  noise: 'Noise',
  filter: 'Filter',
  modulation: 'Modulation',
  effects: 'Effects',
};

const ITEMS: Record<string, string> = { oscillators: 'Oscillator', modulation: 'Modulator', effects: 'Effect' };

const PART_FIELDS: Record<string, Record<string, string>> = {
  export: { sampleRate: 'Sample rate', bitDepth: 'Bit depth' },
  oscillators: { waveform: 'Waveform', frequency: 'Frequency', detune: 'Detune', gain: 'Gain' },
  noise: { type: 'Noise type', gain: 'Noise gain' },
  filter: { type: 'Filter type', frequency: 'Filter cutoff', q: 'Filter Q' },
};

/** The item at `index` of a list in the file, such as the second modulator. */
function itemOf(raw: unknown, list: string, index: number): Record<string, unknown> {
  const items = (raw as Record<string, unknown> | null)?.[list];
  const item: unknown = Array.isArray(items) ? items[index] : undefined;
  return typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
}

/**
 * The plain name of the field at `path`, such as "LFO rate" for
 * "$.modulation[1].rate". `raw` is the file, to tell an LFO from an envelope
 * and one effect from another.
 */
export function fieldLabel(path: string, raw: unknown): string {
  const match = /^\$\.(\w+)(?:\[(\d+)\])?(?:\.(\w+))?$/.exec(path);
  if (!match) return path === '$' ? 'The patch' : path;
  const [, top, index, key] = match as unknown as [string, string, string | undefined, string | undefined];
  const i = index === undefined ? null : Number(index);
  if (key === undefined) return i !== null ? `${ITEMS[top] ?? capitalise(top)} ${i + 1}` : (TOP_FIELDS[top] ?? top);
  const named = PART_FIELDS[top]?.[key];
  if (named) return named;
  if (top === 'modulation' && i !== null) {
    if (key === 'source') return 'Modulation source';
    if (key === 'target') return 'Target';
    if (itemOf(raw, top, i).source === 'lfo') return `LFO ${key}`;
    return key === 'depth' ? 'Envelope depth' : capitalise(key);
  }
  if (top === 'effects' && i !== null) {
    if (key === 'type') return 'Effect type';
    const type = itemOf(raw, top, i).type;
    return typeof type === 'string' ? `${capitalise(type)} ${key}` : capitalise(key);
  }
  return capitalise(key);
}

const UNITS: Record<string, string> = { s: 'seconds' };

const TYPES: Record<string, string> = {
  number: 'a number',
  integer: 'a whole number',
  text: 'text',
  list: 'a list',
  object: 'a group of settings',
};

/** A found value: text is quoted, numbers are not (spec section 9.5). */
const found = (value: string | number | undefined) => (typeof value === 'number' ? String(value) : JSON.stringify(value ?? ''));

const THINGS: Record<string, string> = { oscillators: 'oscillators', modulation: 'modulators', effects: 'effects' };

/** One validator issue as the problems dialog shows it (spec section 9.5). `raw` is the file. */
export function issueMessage(issue: Issue, raw: unknown): string {
  const { path, code, params } = issue;
  const field = fieldLabel(path, raw);
  switch (code) {
    case 'range': {
      if (path === '$.name') return `Name must be 1 to ${params.max} characters long, with no control characters.`;
      const unit = params.unit ? ` ${UNITS[params.unit] ?? params.unit}` : '';
      return `${field} must be between ${params.min} and ${params.max}${unit} (found ${found(params.value)}).`;
    }
    case 'enum': {
      const unit = path.endsWith('.sampleRate') ? ' Hz' : '';
      return `${field} must be ${orList(String(params.allowed).split(', '))}${unit} (found ${found(params.value)}).`;
    }
    case 'type':
      if (path === '$') return 'The file must hold a patch: a JSON object with its settings inside.';
      if (path === '$.schemaVersion') return 'Schema version must be 1.';
      return `${field} must be ${TYPES[params.type!] ?? params.type}.`;
    case 'required':
      return `${field} is required.`;
    case 'too-many':
      return `A patch can have at most ${params.max} ${THINGS[path.slice(2)] ?? 'items'} (found ${params.value}).`;
    case 'too-few':
      return `A patch needs at least ${params.min} oscillator.`;
    case 'target-missing':
      return `${targetLabel(String(params.target))} can't be modulated because this sound has no ${params.thing}.`;
    case 'target-range': {
      const count = Number(params.count);
      return `Target ${params.target} doesn't exist: this sound has ${count} ${count === 1 ? 'oscillator' : 'oscillators'}.`;
    }
    case 'envelope-taken':
      return `${targetLabel(String(params.target))} already has an envelope. Each setting can have one.`;
    case 'depth-fixed': {
      const label = targetLabel(String(params.target));
      return `Depth must be 1 for ${label.charAt(0).toLowerCase()}${label.slice(1)} (found ${found(params.value)}).`;
    }
    case 'version-newer':
      return `Schema version must be 1 (found ${found(params.value)}).`;
    case 'unknown-field':
      return `${path.replace(/^\$\./, '')} isn't a setting this version knows.`;
    case 'nyquist':
    case 'envelope-too-long':
      return fieldMessage(issue);
  }
}

/** The problems dialog's title (E-PATCH-INVALID). */
export const problemsTitle = (count: number) => `This patch file can't be loaded (${count} ${count === 1 ? 'problem' : 'problems'})`;

export const PROBLEMS_INTRO = 'Your current sound hasn’t changed. Fix these in the file, or choose another file.';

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
