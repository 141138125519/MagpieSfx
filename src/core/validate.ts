import { DEFAULTS } from './defaults';
import { LIMITS, MAX_EFFECTS, MAX_MODULATORS, MAX_OSCILLATORS, NAME_MAX_LENGTH, SEED_MAX, type Limit } from './limits';
import { isAmplitude, parseTarget, TARGET_FORMS } from './targets';
import {
  BIT_DEPTHS,
  EFFECT_TYPES,
  FILTER_TYPES,
  MODULATION_SOURCES,
  NOISE_TYPES,
  SAMPLE_RATES,
  WAVEFORMS,
  type BitDepth,
  type Effect,
  type EffectType,
  type Envelope,
  type FilterType,
  type Modulator,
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
  /** A modulation target that needs something the patch does not have, such as a filter. */
  | 'target-missing'
  | 'target-range'
  /** A second envelope on one target. */
  | 'envelope-taken'
  /** An envelope depth other than 1 on a volume. */
  | 'depth-fixed'
  /** Attack, decay and release add up to more than the duration. */
  | 'envelope-too-long'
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

export function checkLfoRate(value: number, path = '$.modulation[0].rate'): Issue | null {
  return checkRange(path, 'lfoRate', value, 'rate');
}

export function checkLfoDepth(value: number, path = '$.modulation[0].depth'): Issue | null {
  return checkRange(path, 'lfoDepth', value, 'depth');
}

export function checkEnvTime(value: number, field: 'attack' | 'decay' | 'release', path = `$.modulation[0].${field}`): Issue | null {
  return checkRange(path, 'envTime', value, field);
}

export function checkSustain(value: number, path = '$.modulation[0].sustain'): Issue | null {
  return checkRange(path, 'sustain', value);
}

export function checkEnvDepth(value: number, path = '$.modulation[0].depth'): Issue | null {
  return checkRange(path, 'envDepth', value, 'depth');
}

/** Each effect's number fields, and the limits they use. */
export const EFFECT_FIELDS = {
  distortion: { amount: 'amount', mix: 'mix' },
  delay: { time: 'delayTime', feedback: 'feedback', mix: 'mix' },
  reverb: { decay: 'reverbDecay', mix: 'mix' },
} as const satisfies Record<EffectType, Record<string, NumberField>>;

/** Effect types this build can play. Delay and reverb follow in FR-07 part 2. */
const BUILT_EFFECTS: readonly EffectType[] = ['distortion'];

/** Checks one number field of an effect, such as a delay's `time`. */
export function checkEffectField<T extends EffectType>(
  type: T,
  field: keyof (typeof EFFECT_FIELDS)[T] & string,
  value: number,
  path = `$.effects[0].${field}`,
): Issue | null {
  const limit = (EFFECT_FIELDS[type] as Record<string, NumberField>)[field]!;
  return checkRange(path, limit, value, field);
}

/** E-FIELD-ENVELOPE: an envelope must fit in the sound. */
export function checkEnvelopeTiming(
  envelope: Pick<Envelope, 'attack' | 'decay' | 'release'>,
  duration: number,
  path = '$.modulation[0]',
): Issue | null {
  const total = envelope.attack + envelope.decay + envelope.release;
  // Rounded, so 0.1 + 0.2 typed by hand is not reported as too long.
  if (Math.round(total * 1e9) <= Math.round(duration * 1e9)) return null;
  return { path, code: 'envelope-too-long', params: { total: +total.toFixed(6), duration } };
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

  /** `limit` names the field's limits, when they are not under its own name. */
  const readNumber = (
    obj: Raw,
    field: string,
    path: string,
    fallback?: number,
    limit: NumberField = field as NumberField,
  ): number | null => {
    const value = obj[field] === undefined ? fallback : obj[field];
    if (value === undefined) add(path, 'required', { field });
    else if (typeof value !== 'number') add(path, 'type', { field, type: 'number' });
    else {
      const issue = checkRange(path, limit, value, field);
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

  // Targets are checked against the oscillators in the file, even ones with mistakes of their own.
  const oscillatorCount = Array.isArray(raw.oscillators) ? raw.oscillators.length : null;
  const readTarget = (obj: Raw, path: string): string | null => {
    const value = obj.target;
    if (value === undefined) add(path, 'required', { field: 'target' });
    else if (typeof value !== 'string') add(path, 'type', { field: 'target', type: 'text' });
    else {
      const target = parseTarget(value);
      if (!target) add(path, 'enum', { field: 'target', allowed: TARGET_FORMS, value });
      else if (target.kind === 'filter' && raw.filter === undefined) {
        add(path, 'target-missing', { target: value, thing: 'filter' });
      } else if (target.kind === 'oscillator' && oscillatorCount !== null && target.index >= oscillatorCount) {
        add(path, 'target-range', { target: value, count: oscillatorCount });
      } else return value;
    }
    return null;
  };

  const modulation: Modulator[] = [];
  const envelopeTargets = new Set<string>();
  const readEnvelope = (m: Raw, path: string) => {
    warnUnknown(m, ['source', 'target', 'attack', 'decay', 'sustain', 'release', 'depth'], path);
    const target = readTarget(m, `${path}.target`);
    if (target !== null && envelopeTargets.has(target)) {
      add(`${path}.target`, 'envelope-taken', { target });
    }
    if (target !== null) envelopeTargets.add(target);
    const attack = readNumber(m, 'attack', `${path}.attack`, undefined, 'envTime');
    const decay = readNumber(m, 'decay', `${path}.decay`, undefined, 'envTime');
    const sustain = readNumber(m, 'sustain', `${path}.sustain`);
    const release = readNumber(m, 'release', `${path}.release`, undefined, 'envTime');
    let depth = readNumber(m, 'depth', `${path}.depth`, DEFAULTS.envelopeDepth, 'envDepth');
    if (depth !== null && depth !== 1 && target !== null && isAmplitude(target)) {
      add(`${path}.depth`, 'depth-fixed', { target, value: depth });
      depth = null;
    }
    if (attack === null || decay === null || sustain === null || release === null) return;
    // A cross-field check, so it is skipped while the duration is itself wrong.
    if (duration !== null) {
      const issue = checkEnvelopeTiming({ attack, decay, release }, duration, path);
      if (issue) issues.push(issue);
    }
    if (target !== null && depth !== null) {
      modulation.push({ source: 'envelope', target, attack, decay, sustain, release, depth });
    }
  };
  if (raw.modulation !== undefined) {
    if (!Array.isArray(raw.modulation)) add('$.modulation', 'type', { field: 'modulation', type: 'list' });
    else {
      const count = raw.modulation.length;
      if (count > MAX_MODULATORS) add('$.modulation', 'too-many', { max: MAX_MODULATORS, value: count });
      raw.modulation.forEach((m: unknown, i) => {
        const path = `$.modulation[${i}]`;
        if (!isObject(m)) {
          add(path, 'type', { field: 'modulator', type: 'object' });
          return;
        }
        const source = readEnum(m, 'source', MODULATION_SOURCES, `${path}.source`);
        if (source === null) return;
        if (source === 'envelope') {
          readEnvelope(m, path);
          return;
        }
        warnUnknown(m, ['source', 'target', 'waveform', 'rate', 'depth'], path);
        const target = readTarget(m, `${path}.target`);
        const waveform = readEnum<Waveform>(m, 'waveform', WAVEFORMS, `${path}.waveform`, DEFAULTS.lfoWaveform);
        const rate = readNumber(m, 'rate', `${path}.rate`, undefined, 'lfoRate');
        const depth = readNumber(m, 'depth', `${path}.depth`, undefined, 'lfoDepth');
        if (target !== null && waveform !== null && rate !== null && depth !== null) {
          modulation.push({ source, target, waveform, rate, depth });
        }
      });
    }
  }

  const effects: Effect[] = [];
  if (raw.effects !== undefined) {
    if (!Array.isArray(raw.effects)) add('$.effects', 'type', { field: 'effects', type: 'list' });
    else {
      const count = raw.effects.length;
      if (count > MAX_EFFECTS) add('$.effects', 'too-many', { max: MAX_EFFECTS, value: count });
      raw.effects.forEach((e: unknown, i) => {
        const path = `$.effects[${i}]`;
        if (!isObject(e)) {
          add(path, 'type', { field: 'effect', type: 'object' });
          return;
        }
        const type = readEnum<EffectType>(e, 'type', EFFECT_TYPES, `${path}.type`);
        if (type === null) return;
        // Refused rather than silently left out of the sound.
        if (!BUILT_EFFECTS.includes(type)) {
          add(path, 'unsupported', { field: type });
          return;
        }
        const fields = Object.entries(EFFECT_FIELDS[type]) as [string, NumberField][];
        warnUnknown(e, ['type', ...fields.map(([f]) => f)], path);
        const values = fields.map(([f, limit]) => [f, readNumber(e, f, `${path}.${f}`, undefined, limit)] as const);
        if (values.every(([, v]) => v !== null)) effects.push({ type, ...Object.fromEntries(values) } as Effect);
      });
    }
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
      modulation,
      effects,
    },
  };
}
