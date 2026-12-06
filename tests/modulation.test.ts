import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../src/core/limits';
import {
  formatTarget,
  isAmplitude,
  parseTarget,
  targetLabel,
  targetsFor,
  withoutFilter,
  withoutOscillator,
} from '../src/core/targets';
import type { Envelope, Lfo, Modulator, Patch } from '../src/core/types';
import { checkEnvelopeTiming, checkLfoRate, validatePatch, type Issue } from '../src/core/validate';
import { fieldMessage } from '../src/errors/messages';
import { buildGraph } from '../src/engine/graph';
import { fromLog, roundRate, toLog } from '../src/ui/numbers';
import { createStore, fixCount, modulatorField, pageErrors } from '../src/ui/store';
import { loadDefaultPreset } from '../src/presets';

const lfo = (target: string, rate = 6, depth = 0.5): Lfo => ({ source: 'lfo', target, waveform: 'sine', rate, depth });

const env = (target: string, change: Partial<Envelope> = {}): Envelope => ({
  source: 'envelope',
  target,
  attack: 0.1,
  decay: 0.2,
  sustain: 0.5,
  release: 0.3,
  depth: 1,
  ...change,
});

const minimal = (modulation: unknown[], extra: object = {}) => ({
  schemaVersion: 1,
  duration: 1,
  export: { sampleRate: 44100, bitDepth: 16 },
  oscillators: [{ waveform: 'sine', frequency: 440 }],
  modulation,
  ...extra,
});

function issues(raw: unknown): string[] {
  const result = validatePatch(raw);
  return result.ok ? [] : result.issues.map((i) => `${i.path} ${i.code}`);
}

describe('targets', () => {
  it.each([
    ['master.gain', 'Master volume', true],
    ['oscillators.0.frequency', 'Oscillator 1 pitch', false],
    ['oscillators.3.gain', 'Oscillator 4 volume', true],
    ['noise.gain', 'Noise volume', true],
    ['filter.frequency', 'Filter cutoff', false],
  ])('reads %s', (text, label, amplitude) => {
    expect(formatTarget(parseTarget(text)!)).toBe(text);
    expect(targetLabel(text)).toBe(label);
    expect(isAmplitude(text)).toBe(amplitude);
  });

  it.each(['master.frequency', 'oscillators.01.gain', 'oscillators.-1.gain', 'oscillators.0.detune', 'filter.q', ''])(
    'rejects %j',
    (text) => {
      expect(parseTarget(text)).toBeNull();
    },
  );

  it('lists the targets the sound has, in page order', () => {
    const oscillators = loadDefaultPreset().oscillators;
    expect(targetsFor({ oscillators: [...oscillators, ...oscillators] }).map(targetLabel)).toEqual([
      'Master volume',
      'Oscillator 1 pitch',
      'Oscillator 1 volume',
      'Oscillator 2 pitch',
      'Oscillator 2 volume',
      'Noise volume',
    ]);
    expect(targetsFor({ oscillators, filter: { type: 'lowpass', frequency: 500, q: 1 } })).toContain('filter.frequency');
  });

  it('removes an oscillator’s modulators and renumbers later ones (D-14)', () => {
    const before = [
      lfo('oscillators.0.frequency'),
      lfo('oscillators.1.gain'),
      lfo('oscillators.2.frequency'),
      lfo('master.gain'),
      lfo('oscillators.1.frequency'),
    ];
    const { modulation, kept } = withoutOscillator(before, 1);
    expect(kept).toEqual([true, false, true, true, false]);
    expect(modulation.map((m) => m.target)).toEqual(['oscillators.0.frequency', 'oscillators.1.frequency', 'master.gain']);
  });

  it('removes cutoff modulators when the filter goes (D-14)', () => {
    const { modulation, kept } = withoutFilter([lfo('filter.frequency'), lfo('noise.gain'), lfo('filter.frequency')]);
    expect(kept).toEqual([false, true, false]);
    expect(modulation.map((m) => m.target)).toEqual(['noise.gain']);
  });
});

describe('LFO validation', () => {
  const one = (change: object) => minimal([{ ...lfo('oscillators.0.frequency'), ...change }]);

  it('accepts an LFO and fills in the waveform', () => {
    const result = validatePatch(minimal([{ source: 'lfo', target: 'master.gain', rate: 4, depth: 1 }]));
    expect(result.ok && result.patch.modulation).toEqual([lfo('master.gain', 4, 1)]);
  });

  it.each([
    ['rate', 0.1, 0.09],
    ['rate', 50, 50.1],
    ['depth', 0, -0.01],
    ['depth', 1, 1.01],
  ])('checks the limits of %s', (field, good, bad) => {
    expect(issues(one({ [field]: good }))).toEqual([]);
    expect(issues(one({ [field]: bad }))).toEqual([`$.modulation[0].${field} range`]);
  });

  it.each([
    [{ target: 'oscillators.1.gain' }, '$.modulation[0].target target-range'],
    [{ target: 'filter.frequency' }, '$.modulation[0].target target-missing'],
    [{ target: 'oscillators.0.detune' }, '$.modulation[0].target enum'],
    [{ target: 7 }, '$.modulation[0].target type'],
    [{ target: undefined }, '$.modulation[0].target required'],
    [{ rate: undefined }, '$.modulation[0].rate required'],
    [{ waveform: 'saw' }, '$.modulation[0].waveform enum'],
    [{ source: 'random' }, '$.modulation[0].source enum'],
  ])('reports %j', (change, expected) => {
    expect(issues(one(change))).toEqual([expected]);
  });

  it('accepts a cutoff target when there is a filter', () => {
    expect(issues({ ...one({ target: 'filter.frequency' }), filter: { type: 'lowpass', frequency: 500 } })).toEqual([]);
  });

  it('allows at most 8 modulators', () => {
    expect(issues(minimal(Array(8).fill(lfo('master.gain'))))).toEqual([]);
    expect(issues(minimal(Array(9).fill(lfo('master.gain'))))).toEqual(['$.modulation too-many']);
  });

  it('warns about unknown LFO fields', () => {
    expect(validatePatch(one({ phase: 1 }))).toMatchObject({ ok: true, warnings: [{ path: '$.modulation[0].phase' }] });
  });

  it('reports the LFO problems in example 11.6', () => {
    const broken = minimal([{ source: 'lfo', target: 'oscillators.3.frequency', rate: 100, depth: 0.5 }]);
    expect(issues(broken)).toEqual(['$.modulation[0].target target-range', '$.modulation[0].rate range']);
    const result = validatePatch(broken);
    expect(!result.ok && result.issues[0]!.params).toEqual({ target: 'oscillators.3.frequency', count: 1 });
  });

  it('every rate slider step changes the rate and stays in range', () => {
    const { min, max } = LIMITS.lfoRate;
    let previous = 0;
    for (let i = 0; i <= 200; i++) {
      const rate = roundRate(fromLog(i / 200, min, max));
      expect(rate).toBeGreaterThan(previous);
      expect(checkLfoRate(rate)).toBeNull();
      expect(Math.round(toLog(rate, min, max) * 200)).toBe(i);
      previous = rate;
    }
  });
});

// A fake audio context that records how nodes are wired.
class FakeParam {
  inputs: FakeNode[] = [];
  setValueAtTime = vi.fn();
  linearRampToValueAtTime = vi.fn();
  constructor(public value: number) {}
}

class FakeNode {
  outputs: (FakeNode | FakeParam)[] = [];
  type = '';
  buffer: unknown = null;
  gain = new FakeParam(1);
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
  Q = new FakeParam(1);
  start = vi.fn();
  stop = vi.fn();
  constructor(public kind: string) {}
  connect<T extends FakeNode | FakeParam>(target: T): T {
    this.outputs.push(target);
    if (target instanceof FakeParam) target.inputs.push(this);
    return target;
  }
}

class FakeContext {
  destination = new FakeNode('destination');
  oscillators: FakeNode[] = [];
  filters: FakeNode[] = [];
  createGain = () => new FakeNode('gain');
  createOscillator = () => {
    const node = new FakeNode('oscillator');
    this.oscillators.push(node);
    return node;
  };
  createBiquadFilter = () => {
    const node = new FakeNode('filter');
    this.filters.push(node);
    return node;
  };
  createBufferSource = () => new FakeNode('noise');
}

/** An LFO feeding a param, as "lfo <rate> Hz × <scale>". */
const describeLfo = (depth: FakeNode) => {
  const osc = (globalThis as { __ctx?: FakeContext }).__ctx!.oscillators.find((o) => o.outputs.includes(depth))!;
  return `lfo ${osc.type} ${osc.frequency.value} Hz × ${+depth.gain.value.toFixed(6)}`;
};

/** The nodes from `node` to the speakers. */
function chain(node: FakeNode): string[] {
  const steps: string[] = [];
  let current: FakeNode | undefined = node;
  while (current) {
    if (current.kind === 'gain') {
      const lfos = current.gain.inputs.map(describeLfo);
      const automated = current.gain.setValueAtTime.mock.calls.length > 0;
      const faded = automated && current.outputs.some((o) => o instanceof FakeNode && o.kind === 'destination');
      steps.push(
        faded ? 'fade' : automated ? 'envelope' : lfos.length ? `stage (${lfos.join(', ')})` : `gain ${current.gain.value}`,
      );
    } else steps.push(current.kind);
    current = current.outputs.find((o): o is FakeNode => o instanceof FakeNode);
  }
  return steps;
}

describe('LFOs in the graph', () => {
  let ctx: FakeContext;
  beforeEach(() => {
    ctx = new FakeContext();
    (globalThis as { __ctx?: FakeContext }).__ctx = ctx;
  });

  const build = (modulation: Modulator[], change: Partial<Patch> = {}) => {
    const patch = { ...loadDefaultPreset(), modulation, ...change };
    const noise = patch.noise.gain > 0 ? ({} as AudioBuffer) : null;
    return buildGraph(ctx as unknown as BaseAudioContext, patch, noise, 1, 2) as unknown as FakeNode[];
  };

  it('leaves an unmodulated sound as it was', () => {
    const sources = build([]);
    expect(sources).toHaveLength(1);
    expect(chain(sources[0]!)).toEqual(['oscillator', 'gain 0.8', 'fade', 'destination']);
  });

  it('multiplies volumes by one stage per LFO, then the master stages (D-11)', () => {
    const sources = build([lfo('master.gain', 2, 0.25), lfo('oscillators.0.gain', 4, 0.5), lfo('master.gain', 3, 1)]);
    expect(chain(sources[0]!)).toEqual([
      'oscillator',
      'gain 0.8',
      'stage (lfo sine 4 Hz × 0.5)',
      'gain 1',
      'stage (lfo sine 2 Hz × 0.25)',
      'stage (lfo sine 3 Hz × 1)',
      'fade',
      'destination',
    ]);
  });

  it('modulates noise volume through the filter', () => {
    const filter = { type: 'lowpass' as const, frequency: 1000, q: 1 };
    const sources = build([lfo('noise.gain', 5, 0.3)], { noise: { type: 'white', gain: 0.5 }, filter });
    expect(chain(sources[1]!)).toEqual(['noise', 'gain 0.5', 'stage (lfo sine 5 Hz × 0.3)', 'filter', 'fade', 'destination']);
  });

  it('adds base × depth × lfo to pitch and cutoff', () => {
    const filter = { type: 'lowpass' as const, frequency: 2000, q: 1 };
    const square = { ...lfo('filter.frequency', 1, 0.5), waveform: 'square' as const };
    const [oscillator] = build([lfo('oscillators.0.frequency', 6, 0.02), square], { filter });
    expect(oscillator!.frequency.inputs.map(describeLfo)).toEqual(['lfo sine 6 Hz × 8.8']);
    expect(ctx.filters[0]!.frequency.inputs.map(describeLfo)).toEqual(['lfo square 1 Hz × 1000']);
  });

  it('starts and stops LFOs with the sound, after the sound sources', () => {
    const sources = build([lfo('master.gain'), lfo('oscillators.0.frequency')]);
    expect(sources.map((s) => s.kind)).toEqual(['oscillator', 'oscillator', 'oscillator']);
    expect(sources[0]!.frequency.value).toBe(440);
    for (const source of sources) {
      expect(source.start).toHaveBeenCalledWith(1);
      expect(source.stop).toHaveBeenCalledWith(2);
    }
  });
});

describe('LFOs in the store', () => {
  const player = { play: vi.fn(() => Promise.resolve()), stop: vi.fn() };
  beforeEach(() => {
    vi.useFakeTimers();
    player.play.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  const targets = (store: ReturnType<typeof createStore>) => store.get().patch.modulation.map((m) => m.target);

  it('adds a light vibrato on Oscillator 1 pitch (D-25), up to 8', () => {
    const store = createStore(player);
    const id = store.addLfo();
    expect(store.get().patch.modulation).toEqual([lfo('oscillators.0.frequency', 6, 0.02)]);
    expect(store.get().modulatorIds).toEqual([id]);
    expect(store.get().announcement.text).toBe('Modulator 1 added: LFO.');
    for (let i = 0; i < 7; i++) expect(store.addLfo()).not.toBeNull();
    expect(store.addLfo()).toBeNull();
    expect(store.get().patch.modulation).toHaveLength(8);
    expect(store.get().announcement.text).toBe('A sound can have at most 8 modulators.');
  });

  it('changes an LFO and plays it with Auto-play', async () => {
    const store = createStore(player, () => Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }));
    const id = store.addLfo()!;
    store.setAutoPlay(true);
    store.setLfo(id, { target: 'master.gain', rate: 4 });
    expect(store.get().patch.modulation[0]).toMatchObject({ target: 'master.gain', rate: 4 });
    await vi.advanceTimersByTimeAsync(150);
    expect(player.play).toHaveBeenCalledOnce();
  });

  it('removes one and names where focus goes', () => {
    const store = createStore(player);
    const [a, b, c] = [store.addLfo()!, store.addLfo()!, store.addLfo()!];
    expect(store.removeModulator(b)).toBe(c);
    expect(store.get().announcement.text).toBe('Modulator 2 removed. 2 left.');
    expect(store.removeModulator(c)).toBe(a);
    expect(store.removeModulator(a)).toBeNull();
    expect(store.get().patch.modulation).toEqual([]);
  });

  it('blocks Play on an invalid LFO field and drops the error with its card', () => {
    const store = createStore(player);
    const id = store.addLfo()!;
    store.setFieldError(modulatorField(id, 'rate'), 'Enter a value between 0.1 and 50 Hz.');
    expect(store.togglePlay()).toBe(modulatorField(id, 'rate'));
    store.removeModulator(id);
    expect(store.get().fieldErrors).toEqual({});
  });

  it('removes and renumbers modulators with an oscillator (D-14)', () => {
    const store = createStore(player);
    store.addOscillator();
    const third = store.addOscillator()!;
    const [first, second, , last] = [store.addLfo()!, store.addLfo()!, store.addLfo()!, store.addLfo()!];
    store.setLfo(second, { target: 'oscillators.1.gain' });
    store.setLfo(last, { target: 'oscillators.2.frequency' });
    store.setFieldError(modulatorField(second, 'depth'), 'Enter a value between 0 and 1.');
    store.removeOscillator(store.get().oscillatorIds[1]!);
    expect(targets(store)).toEqual(['oscillators.0.frequency', 'oscillators.0.frequency', 'oscillators.1.frequency']);
    expect(store.get().modulatorIds).not.toContain(second);
    expect(store.get().modulatorIds[0]).toBe(first);
    expect(store.get().fieldErrors).toEqual({});
    expect(store.get().banners[0]!.message).toBe('Removed 1 modulator that controlled Oscillator 2.');
    expect(store.get().announcement.text).toBe(
      'Oscillator 2 removed. 2 left. info: Removed 1 modulator that controlled Oscillator 2.',
    );
    vi.advanceTimersByTime(6000);
    expect(store.get().banners).toEqual([]);
    // The renumbered LFO went on following the third oscillator.
    store.removeOscillator(third);
    expect(targets(store)).toEqual(['oscillators.0.frequency', 'oscillators.0.frequency']);
    expect(store.get().modulatorIds).not.toContain(last);
    vi.advanceTimersByTime(6000);
    // Nothing to remove, so no message.
    store.removeOscillator(store.addOscillator()!);
    expect(store.get().banners).toEqual([]);
    expect(store.get().announcement.text).toBe('Oscillator 2 removed. 1 left.');
  });

  it('removes cutoff modulators when the filter is turned off, for good (D-14)', () => {
    const store = createStore(player);
    store.setFilterEnabled(true);
    const [a, b] = [store.addLfo()!, store.addLfo()!];
    store.addLfo();
    store.setLfo(a, { target: 'filter.frequency' });
    store.setLfo(b, { target: 'filter.frequency' });
    store.setFilterEnabled(false);
    expect(targets(store)).toEqual(['oscillators.0.frequency']);
    expect(store.get().announcement.text).toBe('Filter off. info: Removed 2 modulators that controlled Filter cutoff.');
    store.setFilterEnabled(true);
    expect(targets(store)).toEqual(['oscillators.0.frequency']);
  });

  it('Load Default removes every modulator', () => {
    const store = createStore(player);
    store.addLfo();
    store.loadDefault();
    expect(store.get().patch.modulation).toEqual([]);
    expect(store.get().modulatorIds).toEqual([]);
  });
});

describe('envelope validation', () => {
  const one = (change: Partial<Envelope> = {}, extra: object = {}) =>
    minimal([{ ...env('oscillators.0.frequency'), ...change }], extra);

  it('accepts the Retro blip example (11.5) and fills in depth', () => {
    const result = validatePatch({
      schemaVersion: 1,
      name: 'Retro blip',
      seed: 99,
      duration: 0.25,
      export: { sampleRate: 22050, bitDepth: 8 },
      oscillators: [{ waveform: 'square', frequency: 660, detune: 0, gain: 0.5 }],
      noise: { type: 'white', gain: 0.05 },
      filter: { type: 'highpass', frequency: 300, q: 0.707 },
      modulation: [
        { source: 'lfo', target: 'oscillators.0.frequency', waveform: 'sine', rate: 30, depth: 0.05 },
        { source: 'envelope', target: 'master.gain', attack: 0.001, decay: 0.08, sustain: 0.4, release: 0.1 },
      ],
      effects: [],
    });
    expect(result.ok && result.patch.modulation[1]).toEqual(
      env('master.gain', { attack: 0.001, decay: 0.08, sustain: 0.4, release: 0.1 }),
    );
  });

  it('reports the modulation problems in example 11.6, but not the timing', () => {
    const result = issues({
      schemaVersion: 1,
      name: 'Broken',
      duration: 7,
      export: { sampleRate: 44000, bitDepth: 12 },
      oscillators: [{ waveform: 'saw', frequency: 5, gain: 2 }],
      modulation: [
        { source: 'envelope', target: 'filter.frequency', attack: 2, decay: 2, sustain: 0.5, release: 2 },
        { source: 'lfo', target: 'oscillators.3.frequency', rate: 100, depth: 0.5 },
      ],
      effects: [{ type: 'chorus', mix: 0.5 }],
    });
    expect(result.filter((i) => i.startsWith('$.modulation'))).toEqual([
      '$.modulation[0].target target-missing',
      '$.modulation[1].target target-range',
      '$.modulation[1].rate range',
    ]);
    // Exactly the ten problems the spec lists.
    expect(result).toHaveLength(10);
    expect(result.at(-1)).toBe('$.effects[0].type enum');
  });

  it.each([
    ['attack', 0, -0.01],
    ['attack', 5, 5.01],
    ['decay', 0, -0.01],
    ['release', 0, -0.01],
    ['sustain', 0, -0.01],
    ['sustain', 1, 1.01],
    ['depth', 0, -0.1],
    ['depth', 10, 10.1],
  ])('checks the limits of %s', (field, good, bad) => {
    const times = { attack: 0, decay: 0, release: 0 };
    expect(issues(one({ ...times, [field]: good }, { duration: 5 }))).toEqual([]);
    expect(issues(one({ ...times, [field]: bad }, { duration: 5 }))).toEqual([`$.modulation[0].${field} range`]);
  });

  it('allows one envelope per target, and any number of LFOs', () => {
    const twice = minimal([env('master.gain'), lfo('master.gain'), env('master.gain'), env('noise.gain')]);
    expect(issues(twice)).toEqual(['$.modulation[2].target envelope-taken']);
  });

  it('keeps volume envelopes at depth 1', () => {
    expect(issues(minimal([env('master.gain', { depth: 1 })]))).toEqual([]);
    expect(issues(minimal([env('noise.gain', { depth: 2 })]))).toEqual(['$.modulation[0].depth depth-fixed']);
  });

  it('checks that the times fit in the sound, skipping it when the duration is wrong', () => {
    expect(issues(one({ attack: 0.1, decay: 0.2, release: 0.7 }))).toEqual([]);
    expect(issues(one({ attack: 0.5, decay: 0.3, release: 0.3 }))).toEqual(['$.modulation[0] envelope-too-long']);
    expect(issues(one({ attack: 0.5, decay: 0.3, release: 0.3 }, { duration: 6 }))).toEqual(['$.duration range']);
  });

  it('words the timing error as the spec does', () => {
    const issue = checkEnvelopeTiming({ attack: 0.5, decay: 0.3, release: 0.3 }, 1) as Issue;
    expect(fieldMessage(issue)).toBe(
      'Attack, decay and release add up to 1.1 s, which is longer than the sound (1 s). Shorten them or lengthen the sound.',
    );
  });
});

describe('envelopes in the graph', () => {
  let ctx: FakeContext;
  beforeEach(() => {
    ctx = new FakeContext();
    (globalThis as { __ctx?: FakeContext }).__ctx = ctx;
  });

  const build = (modulation: Modulator[], endTime = 2) => {
    const patch = { ...loadDefaultPreset(), modulation };
    return buildGraph(ctx as unknown as BaseAudioContext, patch, null, 1, endTime) as unknown as FakeNode[];
  };
  const calls = (param: FakeParam) => [
    ...param.setValueAtTime.mock.calls.map(([v, t]) => `set ${v} at ${t}`),
    ...param.linearRampToValueAtTime.mock.calls.map(([v, t]) => `ramp ${+v.toFixed(6)} at ${+t.toFixed(6)}`),
  ];

  it('puts the envelope stage before the LFO stages (D-11)', () => {
    const [osc] = build([lfo('master.gain', 4, 0.5), env('master.gain')]);
    expect(chain(osc!)).toEqual(['oscillator', 'gain 0.8', 'gain 1', 'envelope', 'stage (lfo sine 4 Hz × 0.5)', 'fade', 'destination']);
    const stage = osc!.outputs[0] as FakeNode;
    const envelopeStage = (stage.outputs[0] as FakeNode).outputs[0] as FakeNode;
    expect(calls(envelopeStage.gain)).toEqual([
      'set 0 at 1',
      'ramp 1 at 1.1',
      'ramp 0.5 at 1.3',
      'ramp 0.5 at 1.7',
      'ramp 0 at 2',
    ]);
  });

  it('sweeps a pitch from base to base × (1 + depth) and back, like the laser example', () => {
    const [osc] = build([env('oscillators.0.frequency', { attack: 0, decay: 0.3, sustain: 0, release: 0, depth: 6 })]);
    expect(calls(osc!.frequency)).toEqual([
      'set 440 at 1',
      'ramp 3080 at 1',
      'ramp 440 at 1.3',
      'ramp 440 at 2',
      'ramp 440 at 2',
    ]);
  });

  it('never schedules a time earlier than the one before', () => {
    const [osc] = build([env('master.gain', { attack: 0.5, decay: 0.5, release: 0 })], 1.99);
    const stage = ((osc!.outputs[0] as FakeNode).outputs[0] as FakeNode).outputs[0] as FakeNode;
    const times = stage.gain.linearRampToValueAtTime.mock.calls.map(([, t]) => t);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});

describe('envelopes in the store', () => {
  const player = { play: vi.fn(() => Promise.resolve()), stop: vi.fn() };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('adds a fade on Master volume (D-26), then uses the first free target', () => {
    const store = createStore(player);
    store.addEnvelope();
    expect(store.get().announcement.text).toBe('Modulator 1 added: envelope.');
    store.addEnvelope();
    expect(store.get().patch.modulation).toEqual([
      env('master.gain', { attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.1 }),
      env('oscillators.0.frequency', { attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.1 }),
    ]);
  });

  it('shrinks a new envelope to fit a short sound', () => {
    const store = createStore(player);
    store.setDuration(0.1);
    store.addEnvelope();
    const added = store.get().patch.modulation[0] as Envelope;
    expect([added.attack, added.decay, added.release]).toEqual([0.004, 0.047, 0.047]);
    expect(pageErrors(store.get())).toEqual({});
  });

  it('refuses an envelope when every target has one', () => {
    const store = createStore(player);
    for (let i = 0; i < 4; i++) expect(store.addEnvelope()).not.toBeNull();
    expect(store.addEnvelope()).toBeNull();
    expect(store.get().announcement.text).toBe('Every setting already has an envelope. Remove one to add another.');
    // The filter adds a free target.
    store.setFilterEnabled(true);
    expect(store.addEnvelope()).not.toBeNull();
    expect(store.get().patch.modulation.at(-1)!.target).toBe('filter.frequency');
  });

  it('hides the depth on a volume and brings it back on a pitch', () => {
    const store = createStore(player);
    store.addEnvelope();
    const id = store.addEnvelope()!;
    store.setEnvelope(id, { depth: 6 });
    store.setFieldError(modulatorField(id, 'depth'), 'Enter a value between 0 and 10.');
    store.setModulatorTarget(id, 'master.gain'); // Taken, so refused.
    expect(store.get().patch.modulation[1]).toMatchObject({ target: 'oscillators.0.frequency', depth: 6 });
    store.setModulatorTarget(id, 'noise.gain');
    expect(store.get().patch.modulation[1]).toMatchObject({ target: 'noise.gain', depth: 1 });
    expect(store.get().fieldErrors).toEqual({});
    store.setModulatorTarget(id, 'oscillators.0.gain');
    expect(store.get().patch.modulation[1]).toMatchObject({ depth: 1 });
    store.setModulatorTarget(id, 'oscillators.0.frequency');
    expect(store.get().patch.modulation[1]).toMatchObject({ target: 'oscillators.0.frequency', depth: 6 });
  });

  it('flags an envelope when the sound is shortened, and clears it when lengthened (D-13)', () => {
    const store = createStore(player);
    const id = store.addEnvelope()!;
    store.setEnvelope(id, { attack: 0.2 });
    expect(pageErrors(store.get())).toEqual({});
    store.setDuration(0.3);
    expect(store.get().patch.duration).toBe(0.3);
    expect(pageErrors(store.get())[modulatorField(id, 'timing')]).toMatch(/^Attack, decay and release add up to 0.4 s/);
    expect(store.togglePlay()).toBe(modulatorField(id, 'attack'));
    expect(player.play).not.toHaveBeenCalled();
    store.setDuration(0.4);
    expect(pageErrors(store.get())).toEqual({});
  });
});

describe('fields to fix (spec section 9.2)', () => {
  it('counts every field while a shorter sound has flagged an envelope, and says so once', () => {
    const store = createStore({ play: vi.fn(() => Promise.resolve()), stop: vi.fn() });
    const [a, b] = [store.addEnvelope()!, store.addEnvelope()!];
    store.setFieldError('noise-gain', 'Enter a value between 0 and 1.');
    // A field error alone is next to the field being edited, so no count.
    expect(fixCount(store.get())).toBeNull();
    store.setDuration(0.21);
    expect(fixCount(store.get())).toBeNull();
    store.setDuration(0.1);
    expect(fixCount(store.get())).toBe(3);
    expect(store.get().announcement.text).toBe('3 fields need fixing before you can play or export.');
    store.setEnvelope(a, { decay: 0, release: 0.05 });
    store.setEnvelope(b, { decay: 0, release: 0.05 });
    expect(fixCount(store.get())).toBeNull();
    store.setFieldError('noise-gain', null);
    store.setDuration(0.05);
    expect(store.get().announcement.text).toBe('2 fields need fixing before you can play or export.');
    const { id } = store.get().announcement;
    store.setDuration(0.04);
    // Nothing new, so nothing more is said.
    expect(store.get().announcement.id).toBe(id);
  });
});
