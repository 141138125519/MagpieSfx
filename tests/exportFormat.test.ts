import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch } from '../src/core/types';
import type { PlayRequest, RenderedSound } from '../src/engine/live';
import type { RenderResult } from '../src/engine/offline';
import { banner } from '../src/errors/messages';
import { quantise } from '../src/export/wav';
import { createStore, fixCount, pageErrors } from '../src/ui/store';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.useRealTimers());

const SAMPLES = new Float32Array([0, 0.123456, -0.654321, 1]);

function setup() {
  const sounds: RenderedSound[] = [];
  // Like the real player, it waits for the sound before playing it.
  const player = {
    play: vi.fn<(request: PlayRequest, onEnded: () => void) => Promise<void>>(async (request) => {
      sounds.push(await request.sound);
    }),
    stop: vi.fn(),
  };
  const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() =>
    Promise.resolve({ samples: SAMPLES, peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }),
  );
  return { player, render, sounds, store: createStore(player, render) };
}

describe('Play sounds like the export (D-46)', () => {
  it('reuses an up-to-date render, rounded to the bit depth, at the export rate', async () => {
    const { render, sounds, store } = setup();
    store.setExport({ sampleRate: 22050, bitDepth: 8 });
    await vi.advanceTimersByTimeAsync(150);
    expect(render).toHaveBeenCalledTimes(1);
    store.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(render).toHaveBeenCalledTimes(1);
    expect(sounds).toEqual([{ samples: quantise(SAMPLES, 8), sampleRate: 22050 }]);
    expect(sounds[0]!.samples[1]).toBeCloseTo(16 / 127, 6);
  });

  it('renders at once when a render is still due, and shows it on the waveform', async () => {
    const { render, sounds, store } = setup();
    store.setOscillator(1, { frequency: 500 });
    store.togglePlay();
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0]![0].oscillators[0]!.frequency).toBe(500);
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).toHaveBeenCalledTimes(1); // The waiting background render was cancelled.
    expect(store.get().display?.patch).toBe(store.get().patch);
    expect(sounds).toHaveLength(1);
    expect(sounds[0]!.sampleRate).toBe(44100);
  });

  it('shows E-RENDER-FAIL when the render for Play fails, with Retry', async () => {
    const { render, store } = setup();
    render.mockRejectedValueOnce(new Error('no render'));
    store.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().playing).toBe(false);
    const b = store.get().banners[0]!;
    expect(b).toMatchObject({ code: 'E-RENDER-FAIL', details: ['Error: no render'] });
    b.actions!.find((a) => a.label === 'Retry')!.run();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().banners).toEqual([]);
  });

  it('auto-plays a change of sample rate or bit depth at the new settings', async () => {
    const { player, render, sounds, store } = setup();
    store.setAutoPlay(true);
    store.setExport({ sampleRate: 11025 });
    await vi.advanceTimersByTimeAsync(150);
    store.setExport({ bitDepth: 24 });
    await vi.advanceTimersByTimeAsync(150);
    expect(render.mock.calls.map(([p]) => p.export)).toEqual([
      { sampleRate: 11025, bitDepth: 16 },
      { sampleRate: 11025, bitDepth: 24 },
    ]);
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(sounds.map((s) => s.sampleRate)).toEqual([11025, 11025]);
    expect(sounds[1]!.samples).toEqual(quantise(SAMPLES, 24));
  });

  it('goes back to 44100 Hz and 16-bit with the Default preset', () => {
    const { store } = setup();
    store.setExport({ sampleRate: 8000, bitDepth: 8 });
    store.loadDefault();
    expect(store.get().patch.export).toEqual({ sampleRate: 44100, bitDepth: 16 });
  });
});

describe('frequencies above half the sample rate (D-48)', () => {
  const NYQUIST_8K = (field: string) =>
    `At 8000 Hz, ${field} must be below 4000 Hz. Lower this value or choose a higher sample rate.`;

  it('flags an oscillator and the filter cutoff where they are, and says how many need fixing', async () => {
    const { render, store } = setup();
    store.addOscillator();
    store.setOscillator(1, { frequency: 5000 });
    store.setFilterEnabled(true);
    store.setFilter({ frequency: 6000 });
    await vi.advanceTimersByTimeAsync(150);
    render.mockClear();

    store.setExport({ sampleRate: 8000 });
    const s = store.get();
    expect(s.patch.export.sampleRate).toBe(8000); // The change is applied (D-13).
    const [first, second] = s.oscillatorIds;
    expect(pageErrors(s)).toEqual({
      [`osc-${first}-frequency`]: NYQUIST_8K('frequency'),
      'filter-frequency': NYQUIST_8K('cutoff'),
    });
    expect(pageErrors(s)[`osc-${second}-frequency`]).toBeUndefined(); // 440 Hz is fine.
    expect(fixCount(s)).toBe(2);
    expect(s.announcement).toMatchObject({ text: '2 fields need fixing before you can play or export.', urgent: false });

    expect(store.togglePlay()).toBe(`osc-${first}-frequency`);
    expect(await store.exportWav()).toBe(`osc-${first}-frequency`);
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).not.toHaveBeenCalled();

    store.setExport({ sampleRate: 44100 });
    expect(pageErrors(store.get())).toEqual({});
    expect(fixCount(store.get())).toBeNull();
    await vi.advanceTimersByTimeAsync(150);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('clears a flag when the frequency is lowered, and puts what was typed first', () => {
    const { store } = setup();
    store.setOscillator(1, { frequency: 5000 });
    store.setExport({ sampleRate: 8000 });
    store.setFieldError('osc-1-frequency', 'Typed message');
    expect(pageErrors(store.get())['osc-1-frequency']).toBe('Typed message');
    store.setFieldError('osc-1-frequency', null);
    store.setOscillator(1, { frequency: 3000 });
    expect(pageErrors(store.get())).toEqual({});
  });

  it('does not announce again when the rate change flags nothing new', () => {
    const { store } = setup();
    store.setExport({ sampleRate: 8000 });
    expect(store.get().announcement.text).toBe('');
  });
});

it('suggests a lower sample rate or bit depth when an export fails', () => {
  expect(banner('E-EXPORT-FAIL', {}).message).toBe("Couldn't save the WAV file. Try again, or lower the sample rate or bit depth.");
});
