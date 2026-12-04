import { describe, expect, it } from 'vitest';
import { normaliseWavName, slugify } from '../src/core/slug';
import { checkFrequency, validatePatch } from '../src/core/validate';
import { loadDefaultPreset } from '../src/presets';

const minimal = () => ({
  schemaVersion: 1,
  duration: 1,
  export: { sampleRate: 44100, bitDepth: 16 },
  oscillators: [{ waveform: 'sine', frequency: 440 }] as Record<string, unknown>[],
});

/** "path code" for every issue found. */
function issues(raw: unknown): string[] {
  const result = validatePatch(raw);
  return result.ok ? [] : result.issues.map((i) => `${i.path} ${i.code}`);
}

const withOsc = (change: object) => ({ ...minimal(), oscillators: [{ ...minimal().oscillators[0], ...change }] });

describe('validatePatch', () => {
  it('fills in defaults for the minimal patch (11.1)', () => {
    const result = validatePatch(minimal());
    expect(result).toEqual({
      ok: true,
      warnings: [],
      patch: {
        ...minimal(),
        name: 'Untitled',
        seed: 1,
        oscillators: [{ waveform: 'sine', frequency: 440, detune: 0, gain: 1 }],
        noise: { type: 'white', gain: 0 },
        modulation: [],
        effects: [],
      },
    });
  });

  it('accepts the Default preset and does not keep appVersion in memory', () => {
    const patch = loadDefaultPreset();
    expect(patch).toMatchObject({ name: 'Default', duration: 0.5, oscillators: [{ frequency: 440, gain: 0.8 }] });
    expect(patch).not.toHaveProperty('appVersion');
  });

  it.each([
    ['duration', { ...minimal(), duration: 0.01 }, { ...minimal(), duration: 0.009 }, '$.duration range'],
    ['duration', { ...minimal(), duration: 5 }, { ...minimal(), duration: 5.01 }, '$.duration range'],
    ['frequency', withOsc({ frequency: 20 }), withOsc({ frequency: 19.9 }), '$.oscillators[0].frequency range'],
    ['frequency', withOsc({ frequency: 20000 }), withOsc({ frequency: 20001 }), '$.oscillators[0].frequency range'],
    ['detune', withOsc({ detune: -1200 }), withOsc({ detune: -1201 }), '$.oscillators[0].detune range'],
    ['detune', withOsc({ detune: 1200 }), withOsc({ detune: 1201 }), '$.oscillators[0].detune range'],
    ['gain', withOsc({ gain: 0 }), withOsc({ gain: -0.1 }), '$.oscillators[0].gain range'],
    ['gain', withOsc({ gain: 1 }), withOsc({ gain: 1.1 }), '$.oscillators[0].gain range'],
    ['seed', { ...minimal(), seed: 4294967295 }, { ...minimal(), seed: 4294967296 }, '$.seed range'],
    ['seed', { ...minimal(), seed: 0 }, { ...minimal(), seed: -1 }, '$.seed range'],
    ['name', { ...minimal(), name: 'x'.repeat(60) }, { ...minimal(), name: 'x'.repeat(61) }, '$.name range'],
    ['name', { ...minimal(), name: ' a ' }, { ...minimal(), name: '  ' }, '$.name range'],
  ])('checks the limits of %s', (_field, good, bad, expected) => {
    expect(issues(good)).toEqual([]);
    expect(issues(bad)).toEqual([expected]);
  });

  it('checks the allowed lists', () => {
    expect(issues(withOsc({ waveform: 'saw' }))).toEqual(['$.oscillators[0].waveform enum']);
    expect(issues({ ...minimal(), export: { sampleRate: 44000, bitDepth: 12 } })).toEqual([
      '$.export.sampleRate enum',
      '$.export.bitDepth enum',
    ]);
  });

  it('rejects frequencies at or above half the sample rate', () => {
    const at8k = (frequency: number) => ({ ...withOsc({ frequency }), export: { sampleRate: 8000, bitDepth: 16 } });
    expect(issues(at8k(3999))).toEqual([]);
    expect(issues(at8k(4000))).toEqual(['$.oscillators[0].frequency nyquist']);
  });

  it('rejects NaN', () => {
    expect(checkFrequency(NaN, 44100)?.code).toBe('range');
  });

  it('reports every missing field at once', () => {
    expect(issues({})).toEqual([
      '$.schemaVersion required',
      '$.duration required',
      '$.export required',
      '$.oscillators required',
    ]);
  });

  it('checks oscillator count', () => {
    expect(issues({ ...minimal(), oscillators: [] })).toEqual(['$.oscillators too-few']);
    expect(issues({ ...minimal(), oscillators: Array(5).fill(minimal().oscillators[0]) })).toEqual([
      '$.oscillators too-many',
    ]);
  });

  it('reports only the version for a newer format (11.7)', () => {
    expect(issues({ ...minimal(), schemaVersion: 2, duration: 99 })).toEqual(['$.schemaVersion version-newer']);
  });

  it.each([null, [], 'text', 3])('rejects %j as a patch', (raw) => {
    expect(issues(raw)).toEqual(['$ type']);
  });

  it('warns about unknown fields and drops them', () => {
    const result = validatePatch({ ...minimal(), sparkle: 1 });
    expect(result).toMatchObject({ ok: true, warnings: [{ path: '$.sparkle', code: 'unknown-field' }] });
    expect(result.ok && result.patch).not.toHaveProperty('sparkle');
  });

  it('accepts noise and checks its limits', () => {
    const noise = (gain: number, type = 'pink') => issues({ ...minimal(), noise: { type, gain } });
    expect(noise(0.5)).toEqual([]);
    expect(noise(1)).toEqual([]);
    expect(noise(1.1)).toEqual(['$.noise.gain range']);
    expect(noise(-0.1)).toEqual(['$.noise.gain range']);
    expect(noise(0.5, 'blue')).toEqual(['$.noise.type enum']);
  });

  it('accepts a filter, fills in Q and keeps it in the patch', () => {
    const result = validatePatch({ ...minimal(), filter: { type: 'notch', frequency: 1000 } });
    expect(result.ok && result.patch.filter).toEqual({ type: 'notch', frequency: 1000, q: 0.707 });
    const none = validatePatch(minimal());
    expect(none.ok && none.patch).not.toHaveProperty('filter');
  });

  it.each([
    [{ type: 'lowpass', frequency: 20, q: 0.1 }, []],
    [{ type: 'highpass', frequency: 20000, q: 20 }, []],
    [{ type: 'bandpass', frequency: 19.9, q: 1 }, ['$.filter.frequency range']],
    [{ type: 'lowpass', frequency: 1000, q: 0.09 }, ['$.filter.q range']],
    [{ type: 'lowpass', frequency: 1000, q: 20.1 }, ['$.filter.q range']],
    [{ type: 'allpass', frequency: 1000 }, ['$.filter.type enum']],
    [{ frequency: 1000 }, ['$.filter.type required']],
    [{ type: 'lowpass' }, ['$.filter.frequency required']],
    [[], ['$.filter type']],
  ])('checks filter %j', (filter, expected) => {
    expect(issues({ ...minimal(), filter })).toEqual(expected);
  });

  it('checks the cutoff against half the sample rate, calling it the cutoff', () => {
    const at8k = (frequency: number) =>
      validatePatch({ ...minimal(), export: { sampleRate: 8000, bitDepth: 16 }, filter: { type: 'lowpass', frequency } });
    expect(at8k(3999).ok).toBe(true);
    const result = at8k(4000);
    expect(!result.ok && result.issues).toEqual([
      { path: '$.filter.frequency', code: 'nyquist', params: { field: 'cutoff', sampleRate: 8000, limit: 4000, value: 4000 } },
    ]);
  });

  it('warns about unknown filter fields', () => {
    const result = validatePatch({ ...minimal(), filter: { type: 'lowpass', frequency: 500, gain: 2 } });
    expect(result).toMatchObject({ ok: true, warnings: [{ path: '$.filter.gain', code: 'unknown-field' }] });
  });

  it('refuses v1 features rather than leaving them out of the sound', () => {
    expect(issues({ ...minimal(), modulation: [{ source: 'envelope' }], effects: [{}] })).toEqual([
      '$.modulation[0] unsupported',
      '$.effects unsupported',
    ]);
  });
});

describe('file names', () => {
  it.each([
    ['Default', 'default'],
    ['Laser zap', 'laser-zap'],
    ['Zap! (v2)', 'zap-v2'],
    ['???', 'magpiesfx'],
  ])('slugify(%j) is %j', (name, expected) => {
    expect(slugify(name)).toBe(expected);
  });

  it.each([
    ['zap', 'zap.wav'],
    ['zap.WAV', 'zap.wav'],
    ['a/b:c', 'a-b-c.wav'],
    ['  ', 'default.wav'],
    ['.wav', 'default.wav'],
  ])('normaliseWavName(%j) is %j', (typed, expected) => {
    expect(normaliseWavName(typed, 'Default')).toBe(expected);
  });
});
