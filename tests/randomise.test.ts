import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch, SampleRate } from '../src/core/types';
import { validatePatch } from '../src/core/validate';
import type { PlayRequest } from '../src/engine/live';
import type { RenderResult } from '../src/engine/offline';
import { randomise, randomisePatch, RANDOM_GAIN_SUM, RANDOM_KINDS, type RandomKind } from '../src/engine/randomise';
import { loadDefaultPreset } from '../src/presets';
import { createStore } from '../src/ui/store';

const base = (duration = 0.5, sampleRate: SampleRate = 44100): Patch => ({
  ...loadDefaultPreset(),
  name: 'My sound',
  duration,
  export: { sampleRate, bitDepth: 24 },
});

describe('randomisePatch', () => {
  it('gives the same sound for the same seed, and keeps the name, length and export settings', () => {
    const patch = base();
    const a = randomisePatch(patch, 12345);
    expect(randomisePatch(patch, 12345)).toEqual(a);
    expect(randomisePatch(patch, 12346)).not.toEqual(a);
    expect(a).toMatchObject({ name: 'My sound', duration: 0.5, export: { sampleRate: 44100, bitDepth: 24 }, seed: 12345 });
  });

  it('keeps the seed as an unsigned 32-bit number', () => {
    expect(randomisePatch(base(), 4294967295).seed).toBe(4294967295);
  });

  it('never changes the patch it is given', () => {
    const patch = { ...base(), filter: { type: 'highpass' as const, frequency: 300, q: 1 } };
    const copy = structuredClone(patch);
    randomisePatch(patch, 7);
    expect(patch).toEqual(copy);
  });

  it.each([
    [0.01, 8000],
    [0.5, 44100],
    [5, 96000],
    [1, 8000],
  ] as const)('always makes a valid, safe sound (%f s at %i Hz, 1000 seeds)', (duration, sampleRate) => {
    const kinds = new Set<RandomKind>();
    for (let seed = 0; seed < 1000; seed++) {
      const { patch, kind } = randomise(base(duration, sampleRate), seed * 2654435761);
      kinds.add(kind);
      const result = validatePatch(JSON.parse(JSON.stringify(patch)));
      if (!result.ok) throw new Error(`seed ${seed}: ${JSON.stringify(result.issues)}`);
      expect(result.warnings).toEqual([]);

      const sum = patch.oscillators.reduce((a, o) => a + o.gain, 0) + patch.noise.gain;
      expect(sum).toBeLessThanOrEqual(RANDOM_GAIN_SUM + 1e-9);
      expect(sum).toBeGreaterThan(0.4);

      const master = patch.modulation.filter((m) => m.source === 'envelope' && m.target === 'master.gain');
      expect(master).toHaveLength(1);

      for (const o of patch.oscillators) {
        expect(o.frequency).toBeGreaterThanOrEqual(55);
        expect(o.frequency).toBeLessThanOrEqual(2000);
        expect(o.frequency).toBeLessThan(sampleRate / 2);
      }
      // Sweeps never go past the Nyquist limit.
      for (const m of patch.modulation) {
        if (m.source !== 'envelope' || !m.target.endsWith('frequency')) continue;
        const from = m.target === 'filter.frequency' ? patch.filter!.frequency : patch.oscillators[Number(m.target.split('.')[1])]!.frequency;
        expect(from * (1 + m.depth)).toBeLessThan(sampleRate / 2);
      }
      if (patch.filter) expect(patch.filter.q).toBeLessThanOrEqual(5);
    }
    expect([...kinds].sort()).toEqual([...RANDOM_KINDS].sort());
  });

  it('picks each kind about equally often', () => {
    const counts = Object.fromEntries(RANDOM_KINDS.map((k) => [k, 0]));
    for (let seed = 0; seed < 5000; seed++) counts[randomise(base(), seed).kind]!++;
    for (const k of RANDOM_KINDS) expect(counts[k]).toBeGreaterThan(800);
  });
});

describe('Randomise in the store', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const player = { play: vi.fn<(request: PlayRequest, onEnded: () => void) => Promise<void>>(() => Promise.resolve()), stop: vi.fn() };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() =>
      Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }),
    );
    return { player, render, store: createStore(player, render) };
  }

  it('replaces the sound, stops the old one and says so', async () => {
    const { player, render, store } = setup();
    const before = store.get();
    store.togglePlay();
    store.randomise(42);
    const after = store.get();
    expect(after.patch).toEqual(randomisePatch(before.patch, 42));
    expect(player.stop).toHaveBeenCalled();
    expect(after.playing).toBe(false);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.oscillatorIds).toHaveLength(after.patch.oscillators.length);
    expect(after.modulatorIds).toHaveLength(after.patch.modulation.length);
    expect(after.effectIds).toHaveLength(after.patch.effects.length);
    expect(after.oscillatorIds.some((id) => before.oscillatorIds.includes(id))).toBe(false);
    expect(after.announcement).toMatchObject({ text: 'Sound randomised.', urgent: false });
    await vi.advanceTimersByTimeAsync(150);
    // Play rendered the old sound first, because nothing had been rendered yet (D-46).
    expect(render).toHaveBeenCalledTimes(2);
    expect(render).toHaveBeenLastCalledWith(after.patch);
    expect(store.get().display?.patch).toBe(after.patch);
  });

  it('works while a field is invalid, clearing the error', async () => {
    const { render, store } = setup();
    store.setFieldError('duration', 'bad');
    store.randomise(1);
    expect(store.get().fieldErrors).toEqual({});
    await vi.advanceTimersByTimeAsync(150);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('plays after the render only with Auto-play on (D-37)', async () => {
    const { player, store } = setup();
    store.randomise(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.play).not.toHaveBeenCalled();
    store.setAutoPlay(true);
    store.randomise(2);
    expect(player.play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(player.play.mock.calls[0]![0].patch).toEqual(store.get().patch);
  });

  it('uses a fresh random seed each time', () => {
    const { store } = setup();
    store.randomise();
    const first = store.get().patch.seed;
    store.randomise();
    expect(store.get().patch.seed).not.toBe(first);
  });
});
