import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch } from '../src/core/types';
import { buildGraph, createNoiseBuffer } from '../src/engine/graph';
import { AudioBlockedError, AudioInitError, LivePlayer, type PlayRequest, type RenderedSound } from '../src/engine/live';
import type { RenderResult } from '../src/engine/offline';
import { loadDefaultPreset } from '../src/presets';
import { createStore } from '../src/ui/store';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

class FakeNode extends EventTarget {
  connect = vi.fn((node: unknown) => node);
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
  frequency = {};
  detune = {};
  gain = { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
}

class FakeContext {
  static made: FakeContext[] = [];
  static startState = 'running';
  static resume: (ctx: FakeContext) => Promise<void> = (ctx) => {
    ctx.state = 'running';
    return Promise.resolve();
  };
  state = FakeContext.startState;
  currentTime = 5;
  destination = new FakeNode();
  oscillators: FakeNode[] = [];
  gains: FakeNode[] = [];
  constructor() {
    FakeContext.made.push(this);
  }
  resume = vi.fn(() => FakeContext.resume(this));
  createGain = () => {
    const node = new FakeNode();
    this.gains.push(node);
    return node;
  };
  noises: FakeNode[] = [];
  createBuffer = vi.fn(() => ({ copyToChannel: vi.fn() }));
  createBufferSource = () => {
    const node = new FakeNode();
    this.noises.push(node);
    return node;
  };
  filters: (FakeNode & { type?: string; Q: { value?: number } })[] = [];
  createBiquadFilter = () => {
    const node = Object.assign(new FakeNode(), { Q: {} });
    this.filters.push(node);
    return node;
  };
  createOscillator = () => {
    const node = new FakeNode();
    this.oscillators.push(node);
    return node;
  };
}

describe('LivePlayer', () => {
  const goodResume = FakeContext.resume;
  const ended = vi.fn();
  const patch = loadDefaultPreset();
  const samples = new Float32Array([0, 0.5, -0.5, 0]);
  const request = (sound: Promise<RenderedSound> = Promise.resolve({ samples, sampleRate: 22050 })): PlayRequest => ({ patch, sound });
  const context = () => FakeContext.made[0]!;
  const source = (i = 0) => context().noises[i]!;

  beforeEach(() => {
    FakeContext.made = [];
    FakeContext.startState = 'running';
    FakeContext.resume = goodResume;
    ended.mockReset();
    vi.stubGlobal('AudioContext', FakeContext);
  });

  it('makes no AudioContext until the first play, then reuses it', async () => {
    const player = new LivePlayer();
    player.stop();
    expect(FakeContext.made).toHaveLength(0);
    await player.play(request(), ended);
    await player.play(request(), ended);
    expect(FakeContext.made).toHaveLength(1);
  });

  it('plays the rendered sound at the export rate, just ahead, and reports the end (D-46)', async () => {
    await new LivePlayer().play(request(), ended);
    expect(context().createBuffer).toHaveBeenCalledWith(1, 4, 22050);
    const buffer = context().createBuffer.mock.results[0]!.value as { copyToChannel: ReturnType<typeof vi.fn> };
    expect(buffer.copyToChannel).toHaveBeenCalledWith(samples, 0);
    expect(source()).toMatchObject({ buffer });
    expect(source().connect).toHaveBeenCalledWith(context().gains[0]);
    expect(context().gains[0]!.connect).toHaveBeenCalledWith(context().destination);
    expect(source().start.mock.calls[0]![0]).toBeCloseTo(5.03, 9);
    expect(ended).not.toHaveBeenCalled();
    source().dispatchEvent(new Event('ended'));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('starts audio before waiting for the sound, so the click still counts', async () => {
    FakeContext.startState = 'suspended';
    let finish!: (s: RenderedSound) => void;
    const playing = new LivePlayer().play(request(new Promise((r) => (finish = r))), ended);
    await vi.advanceTimersByTimeAsync(0);
    expect(context().resume).toHaveBeenCalled();
    expect(context().noises).toHaveLength(0);
    finish({ samples, sampleRate: 8000 });
    await playing;
    expect(context().createBuffer).toHaveBeenCalledWith(1, 4, 8000);
    expect(source().start).toHaveBeenCalled();
  });

  it('fades out when stopped, and does not report that as an end', async () => {
    const player = new LivePlayer();
    await player.play(request(), ended);
    player.stop();
    const fade = context().gains[0]!.gain.linearRampToValueAtTime.mock.calls[0]!;
    expect(fade[0]).toBe(0);
    expect(source().stop).toHaveBeenLastCalledWith(fade[1]);
    source().dispatchEvent(new Event('ended'));
    expect(ended).not.toHaveBeenCalled();
  });

  it('a new sound replaces the old one, whose end is ignored', async () => {
    const player = new LivePlayer();
    await player.play(request(), ended);
    await player.play(request(), ended);
    expect(source(0).stop).toHaveBeenCalledTimes(1);
    source(0).dispatchEvent(new Event('ended'));
    expect(ended).not.toHaveBeenCalled();
    source(1).dispatchEvent(new Event('ended'));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('plays nothing if stopped while the context is starting', async () => {
    FakeContext.startState = 'suspended';
    const player = new LivePlayer();
    const playing = player.play(request(), ended);
    player.stop();
    await playing;
    expect(context().noises).toHaveLength(0);
  });

  it('plays nothing if stopped while waiting for the sound, even if its render fails', async () => {
    const player = new LivePlayer();
    let fail!: (e: Error) => void;
    const playing = player.play(request(new Promise((_r, reject) => (fail = reject))), ended);
    await vi.advanceTimersByTimeAsync(0);
    player.stop();
    fail(new Error('render'));
    await expect(playing).resolves.toBe(false);
    expect(context().noises).toHaveLength(0);
  });

  it('passes on a failed render', async () => {
    await expect(new LivePlayer().play(request(Promise.reject(new Error('render'))), ended)).rejects.toThrow('render');
  });

  it('reports a context that cannot be created', async () => {
    vi.stubGlobal('AudioContext', function () {
      throw new Error('no device');
    });
    await expect(new LivePlayer().play(request(), ended)).rejects.toBeInstanceOf(AudioInitError);
  });

  it('reports a rejected resume', async () => {
    FakeContext.startState = 'suspended';
    FakeContext.resume = () => Promise.reject(new Error('no'));
    await expect(new LivePlayer().play(request(), ended)).rejects.toBeInstanceOf(AudioBlockedError);
  });

  it('reports a resume that never finishes', async () => {
    FakeContext.startState = 'suspended';
    FakeContext.resume = () => new Promise(() => {});
    const check = expect(new LivePlayer().play(request(), ended)).rejects.toBeInstanceOf(AudioBlockedError);
    await vi.advanceTimersByTimeAsync(3000);
    await check;
  });
});

// The graph is only built for offline renders now, which the waveform, Play and Export all use.
describe('buildGraph', () => {
  const patch = loadDefaultPreset();
  let ctx: FakeContext;
  beforeEach(() => {
    FakeContext.made = [];
    ctx = new FakeContext();
  });
  const build = (p: Patch) => {
    const graph = ctx as unknown as BaseAudioContext;
    return buildGraph(graph, p, createNoiseBuffer(graph, p), 1, 1 + p.duration, ctx.destination as unknown as AudioNode);
  };

  it('makes no noise at volume 0', () => {
    build(patch);
    expect(ctx.createBuffer).not.toHaveBeenCalled();
    expect(ctx.noises).toHaveLength(0);
  });

  it('plays every source for the same time, with noise at the export rate', () => {
    const tone = patch.oscillators[0]!;
    build({ ...patch, oscillators: [tone, tone, tone, tone], noise: { type: 'pink', gain: 0.5 } });
    expect(ctx.createBuffer).toHaveBeenCalledWith(1, 22050, 44100);
    const sources = [...ctx.oscillators, ...ctx.noises];
    expect(sources).toHaveLength(5);
    expect(new Set(sources.map((s) => String([s.start.mock.calls, s.stop.mock.calls]))).size).toBe(1);
    expect(ctx.oscillators[0]!.stop.mock.calls[0]![0]).toBeCloseTo(1.5, 9);
    expect(ctx.gains.slice(1).map((g) => g.gain.value)).toEqual([0.8, 0.8, 0.8, 0.8, 0.5]);
  });

  it('sends every source through the filter, when there is one', () => {
    build({ ...patch, noise: { type: 'white', gain: 0.5 }, filter: { type: 'notch', frequency: 900, q: 3 } });
    const [filter] = ctx.filters;
    expect(filter).toMatchObject({ type: 'notch', frequency: { value: 900 }, Q: { value: 3 } });
    const fade = ctx.gains[0]!;
    expect(filter!.connect).toHaveBeenCalledWith(fade);
    // Each source's volume node feeds the filter, not the fade.
    const volumes = ctx.gains.slice(1);
    expect(volumes).toHaveLength(2);
    for (const volume of volumes) expect(volume.connect).toHaveBeenCalledWith(filter);
  });

  it.each([
    ['lowpass', 0.707, -3.01],
    ['highpass', 10, 20],
    ['lowpass', 1, 0],
    ['bandpass', 4, 4],
    ['notch', 0.5, 0.5],
  ] as const)('gives a %s filter at Q %d the Web Audio Q %d', (type, q, expected) => {
    build({ ...patch, filter: { type, frequency: 1000, q } });
    expect(ctx.filters[0]!.Q.value).toBeCloseTo(expected, 2);
  });

  it('has no filter node without a filter', () => {
    build(patch);
    expect(ctx.filters).toHaveLength(0);
  });
});

describe('preview actions', () => {
  const setup = () => {
    let end = () => {};
    const player = {
      play: vi.fn((_request: PlayRequest, onEnded: () => void) => {
        end = onEnded;
        return Promise.resolve();
      }),
      stop: vi.fn(),
    };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() => Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }));
    return { player, render, store: createStore(player, render), end: () => end() };
  };
  const codes = (store: ReturnType<typeof createStore>) => store.get().banners.map((b) => b.code);

  it('plays, then goes back to Play at the end', () => {
    const { player, store, end } = setup();
    expect(store.togglePlay()).toBeNull();
    expect(player.play.mock.calls[0]![0].patch).toBe(store.get().patch);
    expect(store.get().playing).toBe(true);
    end();
    expect(store.get().playing).toBe(false);
  });

  it('stops on the second press, even with an invalid field', () => {
    const { player, store } = setup();
    store.togglePlay();
    store.setFieldError('duration', 'bad');
    expect(store.togglePlay()).toBeNull();
    expect(player.stop).toHaveBeenCalled();
    expect(store.get().playing).toBe(false);
  });

  it('names the first invalid field instead of playing', () => {
    const { player, store } = setup();
    store.setFieldError('duration', 'bad');
    expect(store.togglePlay()).toBe('duration');
    expect(player.play).not.toHaveBeenCalled();
    expect(store.get().announcement).toMatchObject({ text: 'Fix the highlighted fields first.', urgent: true });
  });

  it.each([
    [new AudioInitError('x'), 'E-AUDIO-INIT'],
    [new AudioBlockedError('x'), 'E-AUDIO-BLOCKED'],
    [new Error('x'), 'E-RENDER-FAIL'],
  ])('reports %s as %s, and Retry plays again', async (error, code) => {
    const { player, store } = setup();
    player.play.mockRejectedValueOnce(error);
    store.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(codes(store)).toEqual([code]);
    expect(store.get().playing).toBe(false);
    store.get().banners[0]!.actions!.find((a) => a.label === 'Retry')!.run();
    expect(codes(store)).toEqual([]);
    expect(store.get().playing).toBe(true);
  });

  describe('auto-play', () => {
    it('is off at first', () => {
      const { player, store } = setup();
      store.setOscillator(1, { frequency: 500 });
      vi.advanceTimersByTime(1000);
      expect(player.play).not.toHaveBeenCalled();
    });

    it('plays once, after the render 150 ms after the last change', async () => {
      const { player, render, store } = setup();
      store.setAutoPlay(true);
      store.setOscillator(1, { frequency: 500 });
      await vi.advanceTimersByTimeAsync(100);
      store.setDuration(1);
      await vi.advanceTimersByTimeAsync(149);
      expect(render).not.toHaveBeenCalled();
      expect(player.play).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(render).toHaveBeenCalledTimes(1);
      expect(player.play).toHaveBeenCalledTimes(1);
      expect(player.play.mock.calls[0]![0].patch).toMatchObject({ duration: 1, oscillators: [{ frequency: 500 }] });
    });

    it('ignores leaving a field without changing it', () => {
      const { player, store } = setup();
      store.setAutoPlay(true);
      store.setOscillator(1, { frequency: 440 });
      vi.advanceTimersByTime(1000);
      expect(player.play).not.toHaveBeenCalled();
    });

    it.each([
      ['an oscillator is added', (s: ReturnType<typeof createStore>) => s.addOscillator()],
      ['noise is changed', (s: ReturnType<typeof createStore>) => s.setNoise({ gain: 0.3 })],
    ['the filter is turned on', (s: ReturnType<typeof createStore>) => s.setFilterEnabled(true)],
    ])('plays when %s', async (_name, act) => {
      const { player, store } = setup();
      store.setAutoPlay(true);
      act(store);
      await vi.advanceTimersByTimeAsync(150);
      expect(player.play).toHaveBeenCalledTimes(1);
    });

    it('stays quiet while a field is invalid', () => {
      const { player, store } = setup();
      store.setAutoPlay(true);
      store.setOscillator(1, { frequency: 500 });
      store.setFieldError('duration', 'bad');
      vi.advanceTimersByTime(1000);
      expect(player.play).not.toHaveBeenCalled();
    });

    it.each([
      ['turned off', (s: ReturnType<typeof createStore>) => s.setAutoPlay(false)],
      ['the Default preset is loaded', (s: ReturnType<typeof createStore>) => s.loadDefault()],
    ])('cancels a waiting sound when %s', async (name, act) => {
      const { player, store } = setup();
      store.setAutoPlay(true);
      store.setOscillator(1, { frequency: 500 });
      act(store);
      await vi.advanceTimersByTimeAsync(1000);
      // Loading a preset plays it with Auto-play on (D-41), never the sound it replaced.
      const played = player.play.mock.calls.map(([p]) => p.patch.oscillators[0]!.frequency);
      expect(played).toEqual(name.includes('Default') ? [440] : []);
    });
  });
});
