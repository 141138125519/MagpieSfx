import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../src/core/limits';
import { checkDuration, checkFrequency, type Issue } from '../src/core/validate';
import { banner, fieldMessage } from '../src/errors/messages';
import * as offline from '../src/engine/offline';
import * as download from '../src/export/download';
import { fromLog, parseNumber, roundFrequency, toLog } from '../src/ui/numbers';
import { createStore } from '../src/ui/store';

describe('messages', () => {
  it('matches the spec wording', () => {
    expect(fieldMessage(checkFrequency(NaN, 44100) as Issue)).toBe('Enter a value between 20 and 20000 Hz.');
    expect(fieldMessage(checkDuration(6) as Issue)).toBe('Enter a value between 0.01 and 5 s.');
    expect(fieldMessage(checkFrequency(4000, 8000) as Issue)).toContain('must be below 4000 Hz');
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

describe('export action', () => {
  const render = vi.spyOn(offline, 'renderOffline');
  const save = vi.spyOn(download, 'downloadBlob');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render.mockReset().mockResolvedValue({ samples: new Float32Array(22050), peak: 0.8, renderMs: 1 });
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
    store.setFieldError('frequency', 'bad');
    expect(await store.exportWav()).toBe('frequency');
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
    store.setFrequency(1000);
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

  it('warns about clipping but still exports', async () => {
    render.mockResolvedValue({ samples: new Float32Array([2]), peak: 2, renderMs: 1 });
    const store = createStore();
    await store.exportWav();
    expect(codes(store)).toEqual(['I-EXPORTED', 'W-CLIPPING']);
  });
});
