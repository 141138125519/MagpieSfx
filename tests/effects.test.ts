import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Effect, Patch } from '../src/core/types';
import { validatePatch } from '../src/core/validate';
import { buildGraph, distortionCurve } from '../src/engine/graph';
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

  it('still refuses delay and reverb until part 2', () => {
    expect(issues(minimal([{ type: 'delay' }, { type: 'reverb' }]))).toEqual([
      '$.effects[0] unsupported',
      '$.effects[1] unsupported',
    ]);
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
}

/** Every path from `node` to the speakers, as lists of node names. */
function paths(node: FakeNode): string[][] {
  const name =
    node.kind === 'gain'
      ? node.gain.setValueAtTime.mock.calls.length
        ? 'fade'
        : `gain ${node.gain.value}`
      : node.kind === 'shaper'
        ? `shaper ${node.oversample}`
        : node.kind;
  if (node.outputs.length === 0) return [[name]];
  return node.outputs.flatMap((o) => paths(o).map((p) => [name, ...p]));
}

describe('effects in the graph', () => {
  const build = (effects: Effect[], change: Partial<Patch> = {}) => {
    const ctx = new FakeContext();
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

  it('plays a change with Auto-play, and Load Default removes every effect', () => {
    const store = createStore(player);
    const id = store.addEffect('distortion')!;
    store.setAutoPlay(true);
    store.setEffect(id, { mix: 1 });
    vi.advanceTimersByTime(150);
    expect(player.play).toHaveBeenCalledOnce();
    store.loadDefault();
    expect(store.get().patch.effects).toEqual([]);
    expect(store.get().effectIds).toEqual([]);
  });
});
