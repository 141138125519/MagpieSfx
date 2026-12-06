import { describe, expect, it } from 'vitest';
import { frameCount, peakOf } from '../src/engine/frames';
import { encodeWav, quantise } from '../src/export/wav';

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

  const RATES = [8000, 11025, 22050, 44100, 48000, 96000] as const;
  const DEPTHS = [8, 16, 24, 32] as const;
  const matrix = RATES.flatMap((rate) => DEPTHS.map((depth) => [rate, depth] as const));

  it.each(matrix)('writes the section 6 header at %d Hz and %d-bit', (rate, depth) => {
    const frames = 11; // Odd, so 8-bit needs its pad byte.
    const buffer = encodeWav(new Float32Array(frames), rate, depth);
    const view = new DataView(buffer);
    const text = (offset: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));
    const extensible = depth > 16;
    const header = extensible ? 68 : 44;
    const data = frames * (depth / 8);
    const pad = data % 2;
    expect(buffer.byteLength).toBe(header + data + pad);
    expect([text(0), text(8), text(12), text(header - 8)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(header + data + pad - 8);
    expect(view.getUint32(16, true)).toBe(extensible ? 40 : 16);
    expect(view.getUint16(20, true)).toBe(extensible ? 0xfffe : 1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(rate);
    expect(view.getUint32(28, true)).toBe((rate * depth) / 8);
    expect(view.getUint16(32, true)).toBe(depth / 8);
    expect(view.getUint16(34, true)).toBe(depth);
    expect(view.getUint32(header - 4, true)).toBe(data);
    if (extensible) {
      expect(view.getUint16(36, true)).toBe(22);
      expect(view.getUint16(38, true)).toBe(depth);
      expect(view.getUint32(40, true)).toBe(4);
      const guid = [...new Uint8Array(buffer, 44, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
      expect(guid).toBe('0100000000001000800000aa00389b71');
    }
    // Silence is 128 in unsigned 8-bit, and 0 otherwise.
    expect(new Uint8Array(buffer, header, data).every((b) => b === (depth === 8 ? 128 : 0))).toBe(true);
    if (pad) expect(view.getUint8(header + data)).toBe(0);
  });

  it('writes 8-bit as unsigned, with a pad byte only for odd lengths', () => {
    const view = new DataView(encodeWav(new Float32Array([0, 1, -1, 2, -2]), 8000, 8));
    expect([0, 1, 2, 3, 4].map((i) => view.getUint8(44 + i))).toEqual([128, 255, 1, 255, 1]);
    expect(view.byteLength).toBe(44 + 5 + 1);
    expect(encodeWav(new Float32Array(4), 8000, 8).byteLength).toBe(44 + 4);
  });

  it('writes 24-bit as 3 little-endian bytes', () => {
    const buffer = encodeWav(new Float32Array([1, -1, 0.5, -0.25]), 44100, 24);
    const bytes = [...new Uint8Array(buffer, 68, 12)];
    expect(bytes).toEqual([0xff, 0xff, 0x7f, 0x01, 0x00, 0x80, 0x00, 0x00, 0x40, 0x00, 0x00, 0xe0]);
  });

  it('writes 32-bit as whole numbers, not floating point', () => {
    const view = new DataView(encodeWav(new Float32Array([1, -1, 0.5, 3]), 48000, 32));
    expect([0, 1, 2, 3].map((i) => view.getInt32(68 + i * 4, true))).toEqual([2147483647, -2147483647, 1073741824, 2147483647]);
  });

  it('gives the 96 kHz, 32-bit, 5 s worst case its expected size', () => {
    expect(encodeWav(new Float32Array(frameCount(5, 96000)), 96000, 32).byteLength).toBe(68 + 480000 * 4);
  });
});

describe('quantise', () => {
  it.each([8, 16, 24, 32] as const)('rounds to the same steps the %d-bit file stores', (depth) => {
    const samples = new Float32Array(Array.from({ length: 200 }, (_, i) => Math.sin(i * 0.37) * 1.2));
    const q = quantise(samples, depth);
    const scale = { 8: 127, 16: 32767, 24: 8388607, 32: 2147483647 }[depth];
    const header = depth > 16 ? 68 : 44;
    const view = new DataView(encodeWav(samples, 44100, depth));
    const read = (i: number) => {
      const o = header + i * (depth / 8);
      if (depth === 8) return view.getUint8(o) - 128;
      if (depth === 16) return view.getInt16(o, true);
      if (depth === 24) return (view.getUint8(o) | (view.getUint8(o + 1) << 8) | (view.getInt8(o + 2) << 16));
      return view.getInt32(o, true);
    };
    for (let i = 0; i < samples.length; i++) expect(Math.round(q[i]! * scale)).toBe(read(i));
    expect(Math.max(...q.map(Math.abs))).toBeLessThanOrEqual(1);
  });

  it('makes 8-bit audibly coarse and leaves 16-bit close', () => {
    const samples = new Float32Array([0.123456, -0.654321]);
    expect(quantise(samples, 8)[0]).toBeCloseTo(16 / 127, 6);
    expect(Math.abs(quantise(samples, 16)[1]! - samples[1]!)).toBeLessThan(1 / 32767);
  });
});
