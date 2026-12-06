import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Effect, Patch } from '../src/core/types';
import { validatePatch } from '../src/core/validate';
import { buildGraph, distortionCurve, reverbImpulse } from '../src/engine/graph';
import { loadDefaultPreset } from '../src/presets';
import { createStore, effectField } from '../src/ui/store';

const minimal = (effects: unknown[]) => ({
  schemaVersion: 1,
  duration: 1,
  export: { sampleRate: 44100, bitDepth: 16 },
  oscillators: [{ waveform: 'sine', frequency: 440 }],
  effects,
});

function issues(raw: unknown): string[] {
  const result = validatePatch(raw);
  return result.ok ? [] : result.issues.map((i) => `${i.path} ${i.code}`);
}

const distortion = (amount = 0.3, mix = 0.5): Effect => ({ type: 'distortion', amount, mix });

describe('effect validation', () => {
  it('accepts distortion and keeps it in the patch', () => {
    const result = validatePatch(minimal([distortion(0.5, 1)]));
    expect(result.ok && result.patch.effects).toEqual([distortion(0.5, 1)]);
  });

  it.each([
    ['amount', 0, -0.01],
    ['amount', 1, 1.01],
    ['mix', 0, -0.01],
    ['mix', 1, 1.01],
  ])('checks the limits of distortion %s', (field, good, bad) => {
    expect(issues(minimal([{ ...distortion(), [field]: good }]))).toEqual([]);
    expect(issues(minimal([{ ...distortion(), [field]: bad }]))).toEqual([`$.effects[0].${field} range`]);
  });

  it.each([
    [{ type: 'chorus', mix: 0.5 }, '$.effects[0].type enum'],
    [{ amount: 0.5, mix: 0.5 }, '$.effects[0].type required'],
    [{ type: 'distortion', mix: 0.5 }, '$.effects[0].amount required'],
    ['loud', '$.effects[0] type'],
  ])('reports %j', (effect, expected) => {
    expect(issues(minimal([effect]))).toEqual([expected]);
  });

  it('allows at most 6 effects', () => {
    expect(issues(minimal(Array(6).fill(distortion())))).toEqual([]);
    expect(issues(minimal(Array(7).fill(distortion())))).toEqual(['$.effects too-many']);
  });

  it('warns about unknown effect fields', () => {
    const result = validatePatch(minimal([{ ...distortion(), drive: 2 }]));
    expect(result).toMatchObject({ ok: true, warnings: [{ path: '$.effects[0].drive', code: 'unknown-field' }] });
  });

  it.each([
    ['delay', 'time', 0.02, 0.019],
    ['delay', 'time', 1, 1.01],
    ['delay', 'feedback', 0, -0.01],
    ['delay', 'feedback', 0.95, 0.96],
    ['delay', 'mix', 1, 1.01],
    ['reverb', 'decay', 0.1, 0.09],
    ['reverb', 'decay', 5, 5.01],
    ['reverb', 'mix', 0, -0.01],
  ])('checks the limits of %s %s', (type, field, good, bad) => {
    const start = { delay: { type: 'delay', time: 0.15, feedback: 0.3, mix: 0.3 }, reverb: { type: 'reverb', decay: 1, mix: 0.3 } };
    const effect = start[type as 'delay' | 'reverb'];
    expect(issues(minimal([{ ...effect, [field]: good }]))).toEqual([]);
    expect(issues(minimal([{ ...effect, [field]: bad }]))).toEqual([`$.effects[0].${field} range`]);
  });

  it.each([
    [
      'Laser zap (11.3)',
      {
        schemaVersion: 1,
        name: 'Laser zap',
        seed: 7,
        duration: 0.4,
        export: { sampleRate: 44100, bitDepth: 16 },
        oscillators: [
          { waveform: 'sawtooth', frequency: 220, detune: 0, gain: 0.5 },
          { waveform: 'square', frequency: 110, detune: 7, gain: 0.25 },
        ],
        noise: { type: 'white', gain: 0 },
        filter: { type: 'lowpass', frequency: 6000, q: 4 },
        modulation: [
          { source: 'envelope', target: 'oscillators.0.frequency', attack: 0.001, decay: 0.3, sustain: 0, release: 0.05, depth: 6 },
          { source: 'envelope', target: 'oscillators.1.frequency', attack: 0.001, decay: 0.3, sustain: 0, release: 0.05, depth: 6 },
          { source: 'envelope', target: 'master.gain', attack: 0.005, decay: 0.1, sustain: 0.6, release: 0.15 },
          { source: 'lfo', target: 'filter.frequency', waveform: 'sine', rate: 12, depth: 0.3 },
        ],
        effects: [
          { type: 'distortion', amount: 0.3, mix: 0.4 },
          { type: 'delay', time: 0.08, feedback: 0.35, mix: 0.25 },
        ],
      },
    ],
    [
      'Explosion (11.4)',
      {
        schemaVersion: 1,
        name: 'Explosion',
        seed: 4242,
        duration: 1.5,
        export: { sampleRate: 44100, bitDepth: 16 },
        oscillators: [{ waveform: 'sine', frequency: 55, detune: 0, gain: 0.3 }],
        noise: { type: 'brown', gain: 0.6 },
        filter: { type: 'lowpass', frequency: 1200, q: 0.7 },
        modulation: [
          { source: 'envelope', target: 'oscillators.0.frequency', attack: 0.001, decay: 0.5, sustain: 0, release: 0.1, depth: 2 },
          { source: 'envelope', target: 'filter.frequency', attack: 0.002, decay: 0.7, sustain: 0.05, release: 0.3, depth: 5 },
          { source: 'envelope', target: 'master.gain', attack: 0.002, decay: 0.4, sustain: 0.35, release: 0.7 },
        ],
        effects: [
          { type: 'distortion', amount: 0.5, mix: 0.6 },
          { type: 'reverb', decay: 1.2, mix: 0.3 },
        ],
      },
    ],
  ])('accepts the %s example', (_name, patch) => {
    const result = validatePatch(patch);
    expect(result.ok && result.patch.effects).toEqual(patch.effects);
  });
});

describe('reverb impulse (D-30)', () => {
  it('lasts the decay time, is as loud as the plain sound and is repeatable', () => {
    const impulse = reverbImpulse(1, 8000, 42);
    expect(impulse).toHaveLength(8000);
    expect(impulse.reduce((sum, x) => sum + x * x, 0)).toBeCloseTo(1, 4);
    expect(reverbImpulse(1, 8000, 42)).toEqual(impulse);
    expect(reverbImpulse(1, 8000, 43)).not.toEqual(impulse);
  });

  it('dies away by about 60 dB over the decay time', () => {
    const impulse = reverbImpulse(2, 44100, 1);
    const rms = (from: number) => {
      const part = impulse.slice(Math.round(from * 44100), Math.round(from * 44100) + 2205);
      return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length);
    };
    // Half the decay time is 30 dB down; 0.05 s windows centred a little in.
    const db = 20 * Math.log10(rms(0.975) / rms(0));
    expect(db).toBeGreaterThan(-32.5);
    expect(db).toBeLessThan(-28.5);
  });
});

describe('distortion curve (D-29)', () => {
  it('is a straight line at amount 0', () => {
    const curve = distortionCurve(0);
    expect(curve).toHaveLength(2049);
    expect([curve[0], curve[512], curve[1024], curve[2048]]).toEqual([-1, -0.5, 0, 1]);
  });

  it.each([0.1, 0.3, 1])('at amount %d keeps silence silent, ends at ±1, is symmetric and rising', (amount) => {
    const curve = distortionCurve(amount);
    expect(curve[1024]).toBe(0);
    expect(curve[0]).toBeCloseTo(-1, 6);
    expect(curve[2048]).toBeCloseTo(1, 6);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]!);
      expect(curve[i]).toBeCloseTo(-curve[2048 - i]!, 6);
    }
  });

  it('pushes quiet sounds up more as the amount rises', () => {
    const at = (amount: number) => distortionCurve(amount)[1024 + 102]!; // input 0.1
    expect(at(0)).toBeCloseTo(0.1, 2);
    expect(at(0.1)).toBeGreaterThan(0.4);
    expect(at(1)).toBeGreaterThan(0.99);
  });
});

class FakeNode {
  outputs: FakeNode[] = [];
  gain = { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
  frequency = { value: 0 };
  detune = { value: 0 };
  Q = { value: 0 };
  type = '';
  curve: Float32Array | null = null;
  oversample = 'none';
  start = vi.fn();
  stop = vi.fn();
  constructor(public kind: string) {}
  connect(target: FakeNode) {
    this.outputs.push(target);
    return target;
  }
}

class FakeContext {
  destination = new FakeNode('destination');
  createGain = () => new FakeNode('gain');
  createOscillator = () => new FakeNode('oscillator');
  createBiquadFilter = () => new FakeNode('filter');
  createBufferSource = () => new FakeNode('noise');
  createWaveShaper = () => new FakeNode('shaper');
  sampleRate = 8000;
  delays: (FakeNode & { delayTime: { value: number } })[] = [];
  createDelay = (max: number) => {
    const node = Object.assign(new FakeNode(`delay (max ${max} s)`), { delayTime: { value: 0 } });
    this.delays.push(node);
    return node;
  };
  convolvers: (FakeNode & { normalize: boolean; buffer: { samples?: Float32Array } | null })[] = [];
  createConvolver = () => {
    const node = Object.assign(new FakeNode('convolver'), { normalize: true, buffer: null });
    this.convolvers.push(node);
    return node;
  };
  createBuffer = (_channels: number, length: number, sampleRate: number) => ({
    length,
    sampleRate,
    samples: undefined as Float32Array | undefined,
    copyToChannel(data: Float32Array) {
      this.samples = data;
    },
  });
}

/** Every path from `node` to the speakers, as lists of node names. A loop is marked, not followed. */
function paths(node: FakeNode, seen: FakeNode[] = []): string[][] {
  const name =
    node.kind === 'gain'
      ? node.gain.setValueAtTime.mock.calls.length
        ? 'fade'
        : `gain ${node.gain.value}`
      : node.kind === 'shaper'
        ? `shaper ${node.oversample}`
        : node.kind;
  if (seen.includes(node)) return [[`back to ${name}`]];
  if (node.outputs.length === 0) return [[name]];
  return node.outputs.flatMap((o) => paths(o, [...seen, node]).map((p) => [name, ...p]));
}

describe('effects in the graph', () => {
  let ctx: FakeContext;
  const build = (effects: Effect[], change: Partial<Patch> = {}) => {
    ctx = new FakeContext();
    const patch = { ...loadDefaultPreset(), effects, ...change };
    return buildGraph(ctx as unknown as BaseAudioContext, patch, null, 0, 1) as unknown as FakeNode[];
  };

  it('splits each effect into a plain and an effect path, in patch order', () => {
    const [osc] = build([distortion(0.3, 0.25), distortion(0.6, 1)]);
    const joined = paths(osc!).map((p) => p.join(' > '));
    const tail = 'fade > destination';
    expect(joined).toEqual([
      `oscillator > gain 0.8 > gain 1 > gain 0.75 > gain 1 > gain 0 > ${tail}`,
      `oscillator > gain 0.8 > gain 1 > gain 0.75 > gain 1 > shaper 4x > gain 1 > ${tail}`,
      `oscillator > gain 0.8 > gain 1 > shaper 4x > gain 0.25 > gain 1 > gain 0 > ${tail}`,
      `oscillator > gain 0.8 > gain 1 > shaper 4x > gain 0.25 > gain 1 > shaper 4x > gain 1 > ${tail}`,
    ]);
  });

  it('puts effects after the filter', () => {
    const filter = { type: 'lowpass' as const, frequency: 1000, q: 1 };
    const [osc] = build([distortion()], { filter });
    expect(paths(osc!)[0]!.slice(0, 4)).toEqual(['oscillator', 'gain 0.8', 'filter', 'gain 1']);
  });

  it('feeds a delay back into itself', () => {
    const [osc] = build([{ type: 'delay', time: 0.15, feedback: 0.3, mix: 0.25 }]);
    expect(ctx.delays[0]!.delayTime.value).toBe(0.15);
    expect(paths(osc!).map((p) => p.join(' > '))).toEqual([
      'oscillator > gain 0.8 > gain 1 > gain 0.75 > fade > destination',
      'oscillator > gain 0.8 > gain 1 > delay (max 1 s) > gain 0.25 > fade > destination',
      'oscillator > gain 0.8 > gain 1 > delay (max 1 s) > gain 0.3 > back to delay (max 1 s)',
    ]);
  });

  it('gives each reverb its own seeded impulse at the context rate', () => {
    build(
      [
        { type: 'reverb', decay: 0.5, mix: 0.3 },
        { type: 'reverb', decay: 0.5, mix: 0.3 },
      ],
      { seed: 10 },
    );
    // Effects are built from the last to the first.
    const [second, first] = ctx.convolvers.map((c) => c.buffer!.samples!);
    expect(ctx.convolvers.map((c) => c.normalize)).toEqual([false, false]);
    expect(first).toEqual(reverbImpulse(0.5, 8000, 11));
    expect(second).toEqual(reverbImpulse(0.5, 8000, 12));
  });

  it('leaves a sound without effects as it was', () => {
    const [osc] = build([]);
    expect(paths(osc!)).toEqual([['oscillator', 'gain 0.8', 'fade', 'destination']]);
  });
});

describe('effects in the store', () => {
  const player = { play: vi.fn(() => Promise.resolve()), stop: vi.fn() };
  beforeEach(() => {
    vi.useFakeTimers();
    player.play.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  const types = (store: ReturnType<typeof createStore>) =>
    store.get().patch.effects.map((e) => (e.type === 'distortion' ? e.amount : e.type));

  it('adds distortion at its start settings (D-28), up to 6', () => {
    const store = createStore(player);
    const id = store.addEffect('distortion');
    expect(store.get().patch.effects).toEqual([distortion(0.3, 0.5)]);
    expect(store.get().effectIds).toEqual([id]);
    expect(store.get().announcement.text).toBe('Effect 1 added: distortion.');
    for (let i = 0; i < 5; i++) expect(store.addEffect('distortion')).not.toBeNull();
    expect(store.addEffect('distortion')).toBeNull();
    expect(store.get().announcement.text).toBe('A sound can have at most 6 effects.');
  });

  it('moves effects and says where they went', () => {
    const store = createStore(player);
    const [a, b, c] = [store.addEffect('distortion')!, store.addEffect('distortion')!, store.addEffect('distortion')!];
    store.setEffect(a, { amount: 0.1 });
    store.setEffect(b, { amount: 0.2 });
    store.setEffect(c, { amount: 0.3 });
    store.moveEffect(c, -1);
    expect(types(store)).toEqual([0.1, 0.3, 0.2]);
    expect(store.get().effectIds).toEqual([a, c, b]);
    expect(store.get().announcement.text).toBe('Effect 3 moved up. It is now effect 2.');
    store.moveEffect(a, 1);
    expect(types(store)).toEqual([0.3, 0.1, 0.2]);
    expect(store.get().announcement.text).toBe('Effect 1 moved down. It is now effect 2.');
    store.moveEffect(c, -1);
    expect(types(store)).toEqual([0.3, 0.1, 0.2]);
    expect(store.get().announcement.text).toBe('This effect is already first.');
    store.moveEffect(b, 1);
    expect(store.get().announcement.text).toBe('This effect is already last.');
  });

  it('removes one, drops its errors and names where focus goes', () => {
    const store = createStore(player);
    const [a, b] = [store.addEffect('distortion')!, store.addEffect('distortion')!];
    store.setFieldError(effectField(a, 'mix'), 'Enter a value between 0 and 1.');
    expect(store.togglePlay()).toBe(effectField(a, 'mix'));
    expect(store.removeEffect(a)).toBe(b);
    expect(store.get().fieldErrors).toEqual({});
    expect(store.get().announcement.text).toBe('Effect 1 removed. 1 left.');
    expect(store.removeEffect(b)).toBeNull();
  });

  it('adds delay and reverb at their start settings (D-28)', () => {
    const store = createStore(player);
    store.addEffect('delay');
    store.addEffect('reverb');
    expect(store.get().patch.effects).toEqual([
      { type: 'delay', time: 0.15, feedback: 0.3, mix: 0.3 },
      { type: 'reverb', decay: 1, mix: 0.3 },
    ]);
    expect(store.get().announcement.text).toBe('Effect 2 added: reverb.');
  });

  it('plays a change with Auto-play, after the waveform render, and Load Default removes every effect', async () => {
    const store = createStore(player, () => Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }));
    const id = store.addEffect('distortion')!;
    store.setAutoPlay(true);
    store.setEffect(id, { mix: 1 });
    await vi.advanceTimersByTimeAsync(150);
    expect(player.play).toHaveBeenCalledOnce();
    store.loadDefault();
    expect(store.get().patch.effects).toEqual([]);
    expect(store.get().effectIds).toEqual([]);
  });
});
