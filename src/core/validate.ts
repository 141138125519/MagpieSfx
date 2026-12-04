import { DEFAULTS } from './defaults';
import { LIMITS, MAX_OSCILLATORS, NAME_MAX_LENGTH, SEED_MAX, type Limit } from './limits';
import {
  BIT_DEPTHS,
  FILTER_TYPES,
  NOISE_TYPES,
  SAMPLE_RATES,
  WAVEFORMS,
  type BitDepth,
  type FilterType,
  type NoiseType,
  type Oscillator,
  type Patch,
  type SampleRate,
  type Waveform,
} from './types';

/** Issues carry codes and parameters, never text (D-16). */
export type IssueCode =
  | 'type'
  | 'required'
  | 'range'
  | 'enum'
  | 'nyquist'
  | 'too-many'
  | 'too-few'
  | 'version-newer'
  | 'unknown-field'
  /** A v1 feature that this build cannot play yet. */
  | 'unsupported';

export interface Issue {
  path: string;
  code: IssueCode;
  params: Record<string, string | number>;
}

export type ValidateResult =
  | { ok: true; patch: Patch; warnings: Issue[] }
  | { ok: false; issues: Issue[] };

type Raw = Record<string, unknown>;
type NumberField = keyof typeof LIMITS;

const PATCH_FIELDS = [
  'schemaVersion',
  'name',
  'appVersion',
  'seed',
  'duration',
  'export',
  'oscillators',
  'noise',
  'filter',
  'modulation',
  'effects',
];

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

const isOneOf = <T>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

function hasControlCharacters(text: string): boolean {
  return [...text].some((c) => {
    const code = c.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
}

/** `name` is the field's name in messages, if it differs from its limits. */
function checkRange(path: string, field: NumberField, value: number, name: string = field): Issue | null {
  const { min, max, unit }: Limit = LIMITS[field];
  if (Number.isFinite(value) && value >= min && value <= max) return null;
  return { path, code: 'range', params: { field: name, min, max, unit, value } };
}

export function checkDuration(value: number, path = '$.duration'): Issue | null {
  return checkRange(path, 'duration', value);
}

export function checkDetune(value: number, path = '$.oscillators[0].detune'): Issue | null {
  return checkRange(path, 'detune', value);
}

export function checkQ(value: number, path = '$.filter.q'): Issue | null {
  return checkRange(path, 'q', value);
}

export function checkGain(value: number, path = '$.oscillators[0].gain'): Issue | null {
  return checkRange(path, 'gain', value);
}

/** Pass `sampleRate` as null to skip the Nyquist check. */
export function checkFrequency(
  value: number,
  sampleRate: number | null,
  path = '$.oscillators[0].frequency',
  name: 'frequency' | 'cutoff' = 'frequency',
): Issue | null {
  const issue = checkRange(path, 'frequency', value, name);
  if (issue) return issue;
  if (sampleRate !== null && value >= sampleRate / 2) {
    return {
      path,
      code: 'nyquist',
      params: { field: name, sampleRate, limit: sampleRate / 2, value },
    };
  }
  return null;
}

/** Validates a raw patch, reporting every issue, and fills in defaults. */
export function validatePatch(raw: unknown): ValidateResult {
  const issues: Issue[] = [];
  const warnings: Issue[] = [];
  const add = (path: string, code: IssueCode, params: Issue['params'] = {}) => {
    issues.push({ path, code, params });
  };

  if (!isObject(raw)) {
    return { ok: false, issues: [{ path: '$', code: 'type', params: { type: 'object' } }] };
  }

  const warnUnknown = (obj: Raw, known: readonly string[], path: string) => {
    for (const key of Object.keys(obj)) {
      if (!known.includes(key)) warnings.push({ path: `${path}.${key}`, code: 'unknown-field', params: {} });
    }
  };

  const readNumber = (obj: Raw, field: NumberField, path: string, fallback?: number): number | null => {
    const value = obj[field] === undefined ? fallback : obj[field];
    if (value === undefined) add(path, 'required', { field });
    else if (typeof value !== 'number') add(path, 'type', { field, type: 'number' });
    else {
      const issue = checkRange(path, field, value);
      if (!issue) return value;
      issues.push(issue);
    }
    return null;
  };

  const readEnum = <T>(obj: Raw, field: string, list: readonly T[], path: string, fallback?: T): T | null => {
    const value = obj[field] === undefined ? fallback : obj[field];
    if (value === undefined) add(path, 'required', { field });
    else if (isOneOf(list, value)) return value;
    else add(path, 'enum', { field, allowed: list.join(', '), value: String(value) });
    return null;
  };

  const version = raw.schemaVersion;
  if (version === undefined) add('$.schemaVersion', 'required', { field: 'schemaVersion' });
  else if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    add('$.schemaVersion', 'type', { field: 'schemaVersion', type: 'integer' });
  } else if (version > 1) {
    // A newer format cannot be judged by these rules, so report only this.
    return { ok: false, issues: [{ path: '$.schemaVersion', code: 'version-newer', params: { value: version } }] };
  }

  warnUnknown(raw, PATCH_FIELDS, '$');

  let name: string = DEFAULTS.name;
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string') add('$.name', 'type', { field: 'name', type: 'text' });
    else {
      name = raw.name.trim();
      if (name.length < 1 || name.length > NAME_MAX_LENGTH || hasControlCharacters(name)) {
        add('$.name', 'range', { field: 'name', min: 1, max: NAME_MAX_LENGTH, unit: 'characters', value: name });
      }
    }
  }

  let seed: number = DEFAULTS.seed;
  if (raw.seed !== undefined) {
    if (typeof raw.seed !== 'number' || !Number.isInteger(raw.seed)) {
      add('$.seed', 'type', { field: 'seed', type: 'integer' });
    } else if (raw.seed < 0 || raw.seed > SEED_MAX) {
      add('$.seed', 'range', { field: 'seed', min: 0, max: SEED_MAX, unit: '', value: raw.seed });
    } else {
      seed = raw.seed;
    }
  }

  const duration = readNumber(raw, 'duration', '$.duration');

  let sampleRate: SampleRate | null = null;
  let bitDepth: BitDepth | null = null;
  if (raw.export === undefined) add('$.export', 'required', { field: 'export' });
  else if (!isObject(raw.export)) add('$.export', 'type', { field: 'export', type: 'object' });
  else {
    warnUnknown(raw.export, ['sampleRate', 'bitDepth'], '$.export');
    sampleRate = readEnum(raw.export, 'sampleRate', SAMPLE_RATES, '$.export.sampleRate');
    bitDepth = readEnum(raw.export, 'bitDepth', BIT_DEPTHS, '$.export.bitDepth');
  }

  const oscillators: Oscillator[] = [];
  if (raw.oscillators === undefined) add('$.oscillators', 'required', { field: 'oscillators' });
  else if (!Array.isArray(raw.oscillators)) add('$.oscillators', 'type', { field: 'oscillators', type: 'list' });
  else {
    const count = raw.oscillators.length;
    if (count < 1) add('$.oscillators', 'too-few', { min: 1, value: count });
    if (count > MAX_OSCILLATORS) add('$.oscillators', 'too-many', { max: MAX_OSCILLATORS, value: count });
    raw.oscillators.forEach((osc: unknown, i) => {
      const path = `$.oscillators[${i}]`;
      if (!isObject(osc)) {
        add(path, 'type', { field: 'oscillator', type: 'object' });
        return;
      }
      warnUnknown(osc, ['waveform', 'frequency', 'detune', 'gain'], path);
      const waveform = readEnum<Waveform>(osc, 'waveform', WAVEFORMS, `${path}.waveform`);
      const frequency = readNumber(osc, 'frequency', `${path}.frequency`);
      if (frequency !== null) {
        const issue = checkFrequency(frequency, sampleRate, `${path}.frequency`);
        if (issue) issues.push(issue);
      }
      const detune = readNumber(osc, 'detune', `${path}.detune`, DEFAULTS.detune);
      const gain = readNumber(osc, 'gain', `${path}.gain`, DEFAULTS.gain);
      if (waveform !== null && frequency !== null && detune !== null && gain !== null) {
        oscillators.push({ waveform, frequency, detune, gain });
      }
    });
  }

  let noise: Patch['noise'] = { type: DEFAULTS.noiseType, gain: DEFAULTS.noiseGain };
  if (raw.noise !== undefined) {
    if (!isObject(raw.noise)) add('$.noise', 'type', { field: 'noise', type: 'object' });
    else {
      warnUnknown(raw.noise, ['type', 'gain'], '$.noise');
      const type = readEnum<NoiseType>(raw.noise, 'type', NOISE_TYPES, '$.noise.type', DEFAULTS.noiseType);
      const gain = readNumber(raw.noise, 'gain', '$.noise.gain', DEFAULTS.noiseGain);
      if (type !== null && gain !== null) noise = { type, gain };
    }
  }

  let filter: Patch['filter'];
  if (raw.filter !== undefined) {
    if (!isObject(raw.filter)) add('$.filter', 'type', { field: 'filter', type: 'object' });
    else {
      warnUnknown(raw.filter, ['type', 'frequency', 'q'], '$.filter');
      const type = readEnum<FilterType>(raw.filter, 'type', FILTER_TYPES, '$.filter.type');
      const frequency = readNumber(raw.filter, 'frequency', '$.filter.frequency');
      if (frequency !== null) {
        const issue = checkFrequency(frequency, sampleRate, '$.filter.frequency', 'cutoff');
        if (issue) issues.push(issue);
      }
      const q = readNumber(raw.filter, 'q', '$.filter.q', DEFAULTS.filterQ);
      if (type !== null && frequency !== null && q !== null) filter = { type, frequency, q };
    }
  }

  // v1 features: refused rather than silently left out of the sound.
  for (const field of ['modulation', 'effects'] as const) {
    const value = raw[field];
    if (value === undefined) continue;
    if (!Array.isArray(value)) add(`$.${field}`, 'type', { field, type: 'list' });
    else if (value.length > 0) add(`$.${field}`, 'unsupported', { field });
  }

  if (issues.length > 0 || duration === null || sampleRate === null || bitDepth === null) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    warnings,
    patch: {
      schemaVersion: 1,
      name,
      seed,
      duration,
      export: { sampleRate, bitDepth },
      oscillators,
      noise,
      ...(filter && { filter }),
      modulation: [],
      effects: [],
    },
  };
}
