import { describe, expect, it } from 'vitest';
import { frameCount, peakOf } from '../src/engine/offline';
import { encodeWav } from '../src/export/wav';

describe('frameCount', () => {
  it.each([
    [0.07, 44100, 3087],
    [0.57, 44100, 25137],
    [0.25, 22050, 5513],
    [0.01, 44100, 441],
    [5, 96000, 480000],
  ])('%d s at %d Hz is %d frames', (duration, rate, frames) => {
    expect(frameCount(duration, rate)).toBe(frames);
  });
});

it('peakOf finds the largest size, positive or negative', () => {
  expect(peakOf(new Float32Array([0.25, -0.75, 0.5]))).toBe(0.75);
});

describe('encodeWav', () => {
  it.each([
    ['A-02', 1, 88244],
    ['A-04', 0.5, 44144],
  ])('%s file size', (_id, duration, bytes) => {
    expect(encodeWav(new Float32Array(frameCount(duration, 44100)), 44100, 16).byteLength).toBe(bytes);
  });

  it.each([8000, 11025, 22050, 44100, 48000, 96000])('writes a correct header at %d Hz', (rate) => {
    const view = new DataView(encodeWav(new Float32Array(10), rate, 16));
    const text = (offset: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));
    expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(44 + 20 - 8);
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(rate);
    expect(view.getUint32(28, true)).toBe(rate * 2);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(20);
  });

  it('scales samples and clips at plus and minus 1', () => {
    const view = new DataView(encodeWav(new Float32Array([0, 1, -1, 2, -2, 0.5]), 44100, 16));
    const values = [0, 1, 2, 3, 4, 5].map((i) => view.getInt16(44 + i * 2, true));
    expect(values).toEqual([0, 32767, -32767, 32767, -32767, 16384]);
  });

  it.each([8, 24, 32] as const)('refuses %d-bit until FR-13', (depth) => {
    expect(() => encodeWav(new Float32Array(1), 44100, depth)).toThrow();
  });
});
