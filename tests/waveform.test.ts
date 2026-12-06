import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch } from '../src/core/types';
import { columns, peakDb, peakSpoken, peakText, readoutText, waveformLabel } from '../src/engine/columns';
import type { RenderResult } from '../src/engine/offline';
import { createStore } from '../src/ui/store';

describe('columns', () => {
  it('gives the exact min and max of each column', () => {
    const samples = Float32Array.from([0.1, -0.5, 0.3, 0.9, -0.2, 0, 0.4, -1.2]);
    const { min, max } = columns(samples, 4);
    expect(Array.from(min)).toEqual([-0.5, 0.3, -0.2, -1.2].map(Math.fround));
    expect(Array.from(max)).toEqual([0.1, 0.9, 0, 0.4].map(Math.fround));
  });

  it('never loses a peak in a long sound', () => {
    const samples = new Float32Array(480000);
    samples[123457] = 1.5;
    samples[400001] = -0.75;
    const { min, max } = columns(samples, 300);
    expect(Math.max(...max)).toBe(1.5);
    expect(Math.min(...min)).toBe(-0.75);
    expect(max.filter((v) => v > 0)).toHaveLength(1);
  });

  it('shows the sample under each column when there are more columns than samples', () => {
    const samples = Float32Array.from([0.5, -0.5]);
    const { min, max } = columns(samples, 4);
    expect(Array.from(min)).toEqual([0.5, 0.5, -0.5, -0.5]);
    expect(Array.from(max)).toEqual([0.5, 0.5, -0.5, -0.5]);
  });

  it('copes with no samples or no width', () => {
    expect(columns(new Float32Array(0), 3).max).toHaveLength(3);
    expect(columns(Float32Array.from([1]), 0).max).toHaveLength(0);
  });
});

describe('peak text', () => {
  const minus3 = 10 ** (-3.1 / 20);
  it.each([
    [minus3, -3.1, 'Peak -3.1 dB', 'peak minus 3.1 decibels'],
    [1, 0, 'Peak 0.0 dB', 'peak 0.0 decibels'],
    [0.9999, 0, 'Peak 0.0 dB', 'peak 0.0 decibels'],
    [1.5, 3.5, 'Peak +3.5 dB', 'peak plus 3.5 decibels'],
    [0, null, 'Silent', 'silent'],
    [0.00009, null, 'Silent', 'silent'],
  ])('peak %f is %s dB', (peak, db, text, spoken) => {
    expect(peakDb(peak)).toBe(db);
    expect(peakText(peak)).toBe(text);
    expect(peakSpoken(peak)).toBe(spoken);
  });

  it('writes the readout and label', () => {
    expect(readoutText(0.5, minus3)).toBe('Length 0.50 s · Peak -3.1 dB');
    expect(waveformLabel(0.5, minus3)).toBe('Waveform, 0.50 seconds, peak minus 3.1 decibels');
  });
});

describe('background render', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  const result = (peak: number): RenderResult => ({ samples: new Float32Array(22050), peak, renderMs: 1, buildMs: 0, audioSeconds: 0 });

  function setup(peak = 0.5) {
    const player = { play: vi.fn(() => Promise.resolve()), stop: vi.fn() };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() => Promise.resolve(result(peak)));
    const store = createStore(player, render);
    const codes = () => store.get().banners.map((b) => b.code);
    return { player, render, store, codes };
  }

  it('renders on start and when the Default preset is loaded', async () => {
    const { render, store } = setup();
    expect(store.get().display).toBeNull();
    await store.refresh();
    expect(render).toHaveBeenCalledTimes(1);
    expect(store.get().display).toMatchObject({ peak: 0.5, sampleRate: 44100, patch: store.get().patch });
    store.loadDefault();
    await vi.advanceTimersByTimeAsync(0);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('renders once, 150 ms after a burst of changes', async () => {
    const { render, store } = setup();
    for (let f = 300; f < 400; f += 10) {
      store.setOscillator(1, { frequency: f });
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(render).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0]![0].oscillators[0]!.frequency).toBe(390);
  });

  it('renders without Auto-play, and leaving a field unchanged does nothing', async () => {
    const { player, render, store } = setup();
    store.setOscillator(1, { frequency: 440 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).not.toHaveBeenCalled();
    store.setOscillator(1, { frequency: 500 });
    await vi.advanceTimersByTimeAsync(150);
    expect(render).toHaveBeenCalledTimes(1);
    expect(player.play).not.toHaveBeenCalled();
  });

  it('throws away a slower, older render', async () => {
    const { render, store } = setup();
    let finishOld: (r: RenderResult) => void = () => {};
    render.mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)));
    store.setOscillator(1, { frequency: 500 });
    await vi.advanceTimersByTimeAsync(150);
    store.setOscillator(1, { frequency: 600 });
    await vi.advanceTimersByTimeAsync(150);
    expect(store.get().display?.patch.oscillators[0]!.frequency).toBe(600);
    finishOld(result(0.9));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().display?.patch.oscillators[0]!.frequency).toBe(600);
    expect(store.get().display?.peak).toBe(0.5);
  });

  it('leaves the last waveform while a field is invalid, then renders once it is fixed', async () => {
    const { render, store } = setup();
    await store.refresh();
    const before = store.get().display;
    store.setFieldError('osc-1-frequency', 'bad');
    store.setDuration(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).toHaveBeenCalledTimes(1);
    expect(store.get().display).toBe(before);
    store.setFieldError('osc-1-frequency', null);
    await vi.advanceTimersByTimeAsync(150);
    expect(render).toHaveBeenCalledTimes(2);
    expect(store.get().display?.patch.duration).toBe(1);
  });

  it('does not render again when a cleared error leaves the sound as drawn', async () => {
    const { render, store } = setup();
    await store.refresh();
    store.setFieldError('duration', 'bad');
    store.setFieldError('duration', null);
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('leaves out envelope timing errors too', async () => {
    const { render, store } = setup();
    store.addEnvelope();
    await vi.advanceTimersByTimeAsync(150);
    expect(render).toHaveBeenCalledTimes(1);
    store.setDuration(0.05); // Shorter than the envelope.
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('plays with Auto-play only after the render, never while invalid', async () => {
    const { player, render, store } = setup();
    let finish: (r: RenderResult) => void = () => {};
    render.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    store.setAutoPlay(true);
    store.setOscillator(1, { frequency: 500 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.play).not.toHaveBeenCalled();
    finish(result(0.5));
    await vi.advanceTimersByTimeAsync(0);
    expect(player.play).toHaveBeenCalledTimes(1);

    store.setOscillator(1, { frequency: 600 });
    store.setFieldError('duration', 'bad');
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it('does not play after a render when Auto-play was turned off while waiting', async () => {
    const { player, store } = setup();
    store.setAutoPlay(true);
    store.setOscillator(1, { frequency: 500 });
    store.setAutoPlay(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.play).not.toHaveBeenCalled();
    expect(store.get().display).not.toBeNull();
  });

  it('shows W-CLIPPING, updates it quietly, and clears it when fixed', async () => {
    const { render, store, codes } = setup(1.5);
    store.setOscillator(1, { gain: 1 });
    await vi.advanceTimersByTimeAsync(150);
    expect(codes()).toEqual(['W-CLIPPING']);
    expect(store.get().banners[0]!.message).toContain('3.5 dB over');
    const spoken = store.get().announcement;
    expect(spoken.text).toMatch(/^warning: This sound is too loud/);

    render.mockResolvedValue(result(2));
    store.setOscillator(1, { gain: 0.95 });
    await vi.advanceTimersByTimeAsync(150);
    expect(store.get().banners[0]!.message).toContain('6.0 dB over');
    expect(store.get().announcement).toBe(spoken); // Not spoken again (D-34).

    render.mockResolvedValue(result(0.5));
    store.setOscillator(1, { gain: 0.3 });
    await vi.advanceTimersByTimeAsync(150);
    expect(codes()).toEqual([]);
  });

  it('keeps a dismissed warning away until the problem comes back', async () => {
    const { render, store, codes } = setup(1.5);
    store.setOscillator(1, { gain: 1 });
    await vi.advanceTimersByTimeAsync(150);
    store.dismiss('W-CLIPPING');
    store.setOscillator(1, { gain: 0.95 });
    await vi.advanceTimersByTimeAsync(150);
    expect(codes()).toEqual([]);
    render.mockResolvedValue(result(0.5));
    store.setOscillator(1, { gain: 0.3 });
    await vi.advanceTimersByTimeAsync(150);
    render.mockResolvedValue(result(1.5));
    store.setOscillator(1, { gain: 1 });
    await vi.advanceTimersByTimeAsync(150);
    expect(codes()).toEqual(['W-CLIPPING']);
  });

  it('swaps W-SILENT for W-CLIPPING', async () => {
    const { render, store, codes } = setup(0);
    store.setOscillator(1, { gain: 0 });
    await vi.advanceTimersByTimeAsync(150);
    expect(codes()).toEqual(['W-SILENT']);
    render.mockResolvedValue(result(1.5));
    store.setOscillator(1, { gain: 1 });
    await vi.advanceTimersByTimeAsync(150);
    expect(codes()).toEqual(['W-CLIPPING']);
  });

  it('reports a failed render, and Retry renders again', async () => {
    const { render, store, codes } = setup();
    render.mockRejectedValueOnce(new Error('boom'));
    store.setOscillator(1, { frequency: 500 });
    await vi.advanceTimersByTimeAsync(150);
    expect(codes()).toEqual(['E-RENDER-FAIL']);
    store.get().banners[0]!.actions!.find((a) => a.label === 'Retry')!.run();
    await vi.advanceTimersByTimeAsync(0);
    expect(codes()).toEqual([]);
    expect(store.get().display?.patch.oscillators[0]!.frequency).toBe(500);
  });
});
