import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../src/core/limits';
import { checkDuration, checkFrequency, checkQ, type Issue } from '../src/core/validate';
import { banner, fieldMessage } from '../src/errors/messages';
import * as offline from '../src/engine/offline';
import * as download from '../src/export/download';
import { fromLog, parseNumber, roundFrequency, roundQ, toLog } from '../src/ui/numbers';
import { createStore } from '../src/ui/store';

describe('messages', () => {
  it('matches the spec wording', () => {
    expect(fieldMessage(checkFrequency(NaN, 44100) as Issue)).toBe('Enter a value between 20 and 20000 Hz.');
    expect(fieldMessage(checkDuration(6) as Issue)).toBe('Enter a value between 0.01 and 5 s.');
    expect(fieldMessage(checkFrequency(4000, 8000) as Issue)).toContain('frequency must be below 4000 Hz');
    expect(fieldMessage(checkFrequency(4000, 8000, '$.filter.frequency', 'cutoff') as Issue)).toMatch(/^At 8000 Hz, cutoff must be below 4000 Hz/);
    expect(fieldMessage(checkQ(30) as Issue)).toBe('Enter a value between 0.1 and 20.');
    expect(fieldMessage({ path: '', code: 'range', params: { min: 0, max: 1, unit: '' } })).toBe(
      'Enter a value between 0 and 1.',
    );
    expect(banner('I-EXPORTED', { fileName: 'a.wav', bytes: 44144, sampleRate: 44100, bitDepth: 16 }).message).toBe(
      'Saved a.wav (43.1 KB, 44100 Hz, 16-bit).',
    );
  });
});

describe('numbers', () => {
  it.each([
    ['440', 440],
    [' 0.5 ', 0.5],
    ['.5', 0.5],
    ['abc', NaN],
    ['', NaN],
    ['1e3', NaN],
    ['0x10', NaN],
    ['Infinity', NaN],
  ])('parseNumber(%j) is %d', (text, expected) => {
    expect(parseNumber(text)).toBe(expected);
  });

  it('every slider step changes the frequency and stays in range', () => {
    const { min, max } = LIMITS.frequency;
    let previous = 0;
    for (let i = 0; i <= 1000; i++) {
      const hz = roundFrequency(fromLog(i / 1000, min, max));
      expect(hz).toBeGreaterThan(previous);
      expect(checkFrequency(hz, 44100)).toBeNull();
      // The slider must land back on the same step, or arrow keys get stuck.
      expect(Math.round(toLog(hz, min, max) * 1000)).toBe(i);
      previous = hz;
    }
  });
});

it('every resonance slider step changes Q and stays in range', () => {
  const { min, max } = LIMITS.q;
  let previous = 0;
  for (let i = 0; i <= 200; i++) {
    const q = roundQ(fromLog(i / 200, min, max));
    expect(q).toBeGreaterThan(previous);
    expect(checkQ(q)).toBeNull();
    expect(Math.round(toLog(q, min, max) * 200)).toBe(i);
    previous = q;
  }
});

describe('export action', () => {
  const render = vi.spyOn(offline, 'renderOffline');
  const save = vi.spyOn(download, 'downloadBlob');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render.mockReset().mockResolvedValue({ samples: new Float32Array(22050), peak: 0.8, renderMs: 1, buildMs: 0, audioSeconds: 0 });
    save.mockReset().mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  const codes = (store: ReturnType<typeof createStore>) => store.get().banners.map((b) => b.code);

  it('saves the file and shows a message for 6 seconds', async () => {
    const store = createStore();
    expect(await store.exportWav()).toBeNull();
    expect(save.mock.calls[0]?.[0].size).toBe(44144);
    expect(save.mock.calls[0]?.[1]).toBe('default.wav');
    expect(codes(store)).toEqual(['I-EXPORTED']);
    vi.advanceTimersByTime(6000);
    expect(codes(store)).toEqual([]);
  });

  it('does nothing but name the first invalid field', async () => {
    const store = createStore();
    store.setFieldError('duration', 'bad');
    store.setFieldError('osc-1-frequency', 'bad');
    expect(await store.exportWav()).toBe('osc-1-frequency');
    expect(render).not.toHaveBeenCalled();
    expect(store.get().announcement).toMatchObject({ text: 'Fix the highlighted fields first.', urgent: true });
  });

  it('ignores a second click while busy', async () => {
    const store = createStore();
    await Promise.all([store.exportWav(), store.exportWav()]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(store.get().busy).toBe(false);
  });

  it('reports a failed render and can load the Default preset', async () => {
    render.mockRejectedValue(new Error('no audio'));
    const store = createStore();
    store.setOscillator(1, { frequency: 1000 });
    await store.exportWav();
    expect(codes(store)).toEqual(['E-RENDER-FAIL']);
    expect(store.get().patch.oscillators[0]?.frequency).toBe(1000);
    store.get().banners[0]?.actions?.find((a) => a.label === 'Load Default preset')?.run();
    expect(store.get().patch.oscillators[0]?.frequency).toBe(440);
    expect(codes(store)).toEqual([]);
  });

  it('reports a failed save', async () => {
    save.mockImplementation(() => {
      throw new Error('no disk');
    });
    const store = createStore();
    await store.exportWav();
    expect(codes(store)).toEqual(['E-EXPORT-FAIL']);
    expect(store.get().busy).toBe(false);
  });

  it('warns about silence but still exports', async () => {
    render.mockResolvedValue({ samples: new Float32Array(10), peak: 0, renderMs: 1, buildMs: 0, audioSeconds: 0 });
    const store = createStore();
    await store.exportWav();
    expect(codes(store)).toEqual(['I-EXPORTED', 'W-SILENT']);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('warns about clipping but still exports', async () => {
    render.mockResolvedValue({ samples: new Float32Array([2]), peak: 2, renderMs: 1, buildMs: 0, audioSeconds: 0 });
    const store = createStore();
    await store.exportWav();
    expect(codes(store)).toEqual(['I-EXPORTED', 'W-CLIPPING']);
    expect(store.get().announcement.text).toMatch(/^Saved .* warning: .*too loud.*Lower the oscillator or noise levels\.$/);
  });
});

describe('oscillators and noise', () => {
  const labels = (store: ReturnType<typeof createStore>) => store.get().patch.oscillators.map((o) => o.frequency);

  it('adds up to four, quietly, then refuses', () => {
    const store = createStore();
    expect([1, 2, 3].map(() => store.addOscillator())).toEqual([2, 3, 4]);
    expect(store.get().patch.oscillators[1]).toEqual({ waveform: 'sine', frequency: 440, detune: 0, gain: 0.2 });
    expect(store.get().announcement.text).toBe('Oscillator 4 added.');
    expect(store.addOscillator()).toBeNull();
    expect(store.get().patch.oscillators).toHaveLength(4);
    expect(store.get().announcement.text).toBe('A sound can have at most 4 oscillators.');
  });

  it('keeps the last oscillator', () => {
    const store = createStore();
    expect(store.removeOscillator(1)).toBeNull();
    expect(store.get().patch.oscillators).toHaveLength(1);
  });

  it('removes the right one and names where focus goes', () => {
    const store = createStore();
    store.addOscillator();
    store.addOscillator();
    store.setOscillator(2, { frequency: 200 });
    store.setOscillator(3, { frequency: 300 });
    expect(store.removeOscillator(1)).toBe(2);
    expect(labels(store)).toEqual([200, 300]);
    expect(store.removeOscillator(3)).toBe(2);
    expect(labels(store)).toEqual([200]);
  });

  it('keeps errors with their own card', async () => {
    const store = createStore();
    store.addOscillator();
    store.setFieldError('osc-1-gain', 'bad');
    store.setFieldError('osc-2-detune', 'bad');
    store.setFieldError('noise-gain', 'bad');
    store.removeOscillator(1);
    store.setFieldError('osc-1-gain', 'late');
    expect(Object.keys(store.get().fieldErrors)).toEqual(['osc-2-detune', 'noise-gain']);
    expect(await store.exportWav()).toBe('osc-2-detune');
    store.setFieldError('osc-2-detune', null);
    expect(store.togglePlay()).toBe('noise-gain');
  });

  it('changes noise', () => {
    const store = createStore();
    store.setNoise({ type: 'brown' });
    store.setNoise({ gain: 0.5 });
    expect(store.get().patch.noise).toEqual({ type: 'brown', gain: 0.5 });
  });
});

describe('filter', () => {
  it('starts as low-pass at 2000 Hz the first time', () => {
    const store = createStore();
    expect(store.get().patch.filter).toBeUndefined();
    store.setFilterEnabled(true);
    expect(store.get().patch.filter).toEqual({ type: 'lowpass', frequency: 2000, q: 0.707 });
    expect(store.get().announcement.text).toBe('Filter on.');
  });

  it('restores the last settings and leaves no filter in the patch while off', () => {
    const store = createStore();
    store.setFilterEnabled(true);
    store.setFilter({ type: 'highpass', frequency: 300 });
    store.setFilterEnabled(false);
    expect(store.get().patch).not.toHaveProperty('filter');
    expect(store.get().announcement.text).toBe('Filter off.');
    store.setFilter({ q: 9 });
    expect(store.get().patch).not.toHaveProperty('filter');
    store.setFilterEnabled(true);
    expect(store.get().patch.filter).toEqual({ type: 'highpass', frequency: 300, q: 0.707 });
  });

  it('clears errors on hidden fields, so they cannot block Play', () => {
    const store = createStore();
    store.setFilterEnabled(true);
    store.setFieldError('filter-q', 'bad');
    expect(store.togglePlay()).toBe('filter-q');
    store.setFilterEnabled(false);
    expect(store.get().fieldErrors).toEqual({});
    store.setFieldError('filter-frequency', 'late');
    expect(store.get().fieldErrors).toEqual({});
  });

  it('Load Default turns it off and forgets the settings', () => {
    const store = createStore();
    store.setFilterEnabled(true);
    store.setFilter({ frequency: 300 });
    store.loadDefault();
    expect(store.get().patch).not.toHaveProperty('filter');
    store.setFilterEnabled(true);
    expect(store.get().patch.filter?.frequency).toBe(2000);
  });
});
