import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch } from '../src/core/types';
import { AudioBlockedError, AudioInitError, LivePlayer } from '../src/engine/live';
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
  const context = () => FakeContext.made[0]!;
  const oscillator = (i = 0) => context().oscillators[i]!;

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
    await player.play(patch, ended);
    await player.play(patch, ended);
    expect(FakeContext.made).toHaveLength(1);
  });

  it('plays for exactly the duration and reports the end', async () => {
    await new LivePlayer().play(patch, ended);
    const start = oscillator().start.mock.calls[0]![0] as number;
    expect(start).toBeGreaterThan(5);
    expect(oscillator().stop.mock.calls[0]![0]).toBeCloseTo(start + 0.5, 9);
    expect(ended).not.toHaveBeenCalled();
    oscillator().dispatchEvent(new Event('ended'));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('fades out when stopped, and does not report that as an end', async () => {
    const player = new LivePlayer();
    await player.play(patch, ended);
    player.stop();
    const fade = context().gains[0]!.gain.linearRampToValueAtTime.mock.calls[0]!;
    expect(fade[0]).toBe(0);
    expect(oscillator().stop).toHaveBeenLastCalledWith(fade[1]);
    oscillator().dispatchEvent(new Event('ended'));
    expect(ended).not.toHaveBeenCalled();
  });

  it('a new sound replaces the old one, whose end is ignored', async () => {
    const player = new LivePlayer();
    await player.play(patch, ended);
    await player.play(patch, ended);
    expect(oscillator(0).stop).toHaveBeenCalledTimes(2);
    oscillator(0).dispatchEvent(new Event('ended'));
    expect(ended).not.toHaveBeenCalled();
    oscillator(1).dispatchEvent(new Event('ended'));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('makes no noise at volume 0', async () => {
    await new LivePlayer().play(patch, ended);
    expect(context().createBuffer).not.toHaveBeenCalled();
    expect(context().noises).toHaveLength(0);
  });

  it('plays every source for the same time, with noise at the export rate', async () => {
    const tone = patch.oscillators[0]!;
    const full: Patch = { ...patch, oscillators: [tone, tone, tone, tone], noise: { type: 'pink', gain: 0.5 } };
    await new LivePlayer().play(full, ended);
    expect(context().createBuffer).toHaveBeenCalledWith(1, 22050, 44100);
    const sources = [...context().oscillators, ...context().noises];
    expect(sources).toHaveLength(5);
    expect(new Set(sources.map((s) => String([s.start.mock.calls, s.stop.mock.calls]))).size).toBe(1);
    expect(context().gains.slice(2).map((g) => g.gain.value)).toEqual([0.8, 0.8, 0.8, 0.8, 0.5]);
  });

  it('sends every source through the filter, when there is one', async () => {
    const withFilter: Patch = { ...patch, noise: { type: 'white', gain: 0.5 }, filter: { type: 'notch', frequency: 900, q: 3 } };
    await new LivePlayer().play(withFilter, ended);
    const [filter] = context().filters;
    expect(filter).toMatchObject({ type: 'notch', frequency: { value: 900 }, Q: { value: 3 } });
    const fade = context().gains[1]!;
    expect(filter!.connect).toHaveBeenCalledWith(fade);
    // Each source's volume node feeds the filter, not the fade.
    const volumes = context().gains.slice(2);
    expect(volumes).toHaveLength(2);
    for (const volume of volumes) expect(volume.connect).toHaveBeenCalledWith(filter);
  });

  it.each([
    ['lowpass', 0.707, -3.01],
    ['highpass', 10, 20],
    ['lowpass', 1, 0],
    ['bandpass', 4, 4],
    ['notch', 0.5, 0.5],
  ] as const)('gives a %s filter at Q %d the Web Audio Q %d', async (type, q, expected) => {
    await new LivePlayer().play({ ...patch, filter: { type, frequency: 1000, q } }, ended);
    expect(context().filters[0]!.Q.value).toBeCloseTo(expected, 2);
  });

  it('has no filter node without a filter', async () => {
    await new LivePlayer().play(patch, ended);
    expect(context().filters).toHaveLength(0);
  });

  it('resumes a suspended context', async () => {
    FakeContext.startState = 'suspended';
    await new LivePlayer().play(patch, ended);
    expect(oscillator().start).toHaveBeenCalled();
  });

  it('plays nothing if stopped while the context is starting', async () => {
    FakeContext.startState = 'suspended';
    const player = new LivePlayer();
    const playing = player.play(patch, ended);
    player.stop();
    await playing;
    expect(context().oscillators).toHaveLength(0);
  });

  it('reports a context that cannot be created', async () => {
    vi.stubGlobal('AudioContext', function () {
      throw new Error('no device');
    });
    await expect(new LivePlayer().play(patch, ended)).rejects.toBeInstanceOf(AudioInitError);
  });

  it('reports a rejected resume', async () => {
    FakeContext.startState = 'suspended';
    FakeContext.resume = () => Promise.reject(new Error('no'));
    await expect(new LivePlayer().play(patch, ended)).rejects.toBeInstanceOf(AudioBlockedError);
  });

  it('reports a resume that never finishes', async () => {
    FakeContext.startState = 'suspended';
    FakeContext.resume = () => new Promise(() => {});
    const check = expect(new LivePlayer().play(patch, ended)).rejects.toBeInstanceOf(AudioBlockedError);
    await vi.advanceTimersByTimeAsync(3000);
    await check;
  });
});

describe('preview actions', () => {
  const setup = () => {
    let end = () => {};
    const player = {
      play: vi.fn((_patch: Patch, onEnded: () => void) => {
        end = onEnded;
        return Promise.resolve();
      }),
      stop: vi.fn(),
    };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() => Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0 }));
    return { player, render, store: createStore(player, render), end: () => end() };
  };
  const codes = (store: ReturnType<typeof createStore>) => store.get().banners.map((b) => b.code);

  it('plays, then goes back to Play at the end', () => {
    const { player, store, end } = setup();
    expect(store.togglePlay()).toBeNull();
    expect(player.play.mock.calls[0]![0]).toBe(store.get().patch);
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
      expect(player.play.mock.calls[0]![0]).toMatchObject({ duration: 1, oscillators: [{ frequency: 500 }] });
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
      const played = player.play.mock.calls.map(([p]) => p.oscillators[0]!.frequency);
      expect(played).toEqual(name.includes('Default') ? [440] : []);
    });
  });
});
