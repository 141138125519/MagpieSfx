import type { BitDepth } from '../core/types';

/** The plain PCM header, for 8 and 16 bit (spec section 6). */
const PCM_HEADER_BYTES = 44;
/** The WAVE_FORMAT_EXTENSIBLE header, for 24 and 32 bit (D-12). */
const EXTENSIBLE_HEADER_BYTES = 68;
/** The PCM sub-format GUID, 00000001-0000-0010-8000-00AA00389B71, as stored. */
const PCM_GUID = [0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];

/** The largest whole number each depth stores, so a sample of 1 becomes this. */
const FULL_SCALE: Record<BitDepth, number> = { 8: 127, 16: 32767, 24: 8388607, 32: 2147483647 };

/** One sample clamped to -1 to 1 and rounded to a whole number at this depth, before 8-bit's offset. */
const toInteger = (sample: number, bitDepth: BitDepth) =>
  Math.round(Math.max(-1, Math.min(1, sample)) * FULL_SCALE[bitDepth]);

/**
 * The samples rounded to the steps the file stores: clamped, rounded to the
 * bit depth and scaled back to -1 to 1. Play uses this, so it sounds like
 * the export (D-46).
 */
export function quantise(samples: Float32Array, bitDepth: BitDepth): Float32Array<ArrayBuffer> {
  const scale = FULL_SCALE[bitDepth];
  const out = new Float32Array(samples.length);
  samples.forEach((sample, i) => {
    out[i] = toInteger(sample, bitDepth) / scale;
  });
  return out;
}

/** Encodes mono PCM at any of the four depths (spec section 6). */
export function encodeWav(samples: Float32Array, sampleRate: number, bitDepth: BitDepth): ArrayBuffer {
  const extensible = bitDepth > 16;
  const headerBytes = extensible ? EXTENSIBLE_HEADER_BYTES : PCM_HEADER_BYTES;
  const bytesPerSample = bitDepth / 8;
  const dataBytes = samples.length * bytesPerSample;
  // RIFF chunks have an even length, so odd 8-bit data gets a pad byte that the data size leaves out.
  const padBytes = dataBytes % 2;
  const buffer = new ArrayBuffer(headerBytes + dataBytes + padBytes);
  const view = new DataView(buffer);

  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, extensible ? 40 : 16, true);
  view.setUint16(20, extensible ? 0xfffe : 1, true); // WAVE_FORMAT_EXTENSIBLE or PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  if (extensible) {
    view.setUint16(36, 22, true); // extension size
    view.setUint16(38, bitDepth, true); // valid bits per sample
    view.setUint32(40, 0x4, true); // front centre
    PCM_GUID.forEach((byte, i) => view.setUint8(44 + i, byte));
  }
  text(headerBytes - 8, 'data');
  view.setUint32(headerBytes - 4, dataBytes, true);

  samples.forEach((sample, i) => {
    const offset = headerBytes + i * bytesPerSample;
    const value = toInteger(sample, bitDepth);
    switch (bitDepth) {
      case 8:
        view.setUint8(offset, value + 128); // 8-bit WAV is unsigned.
        break;
      case 16:
        view.setInt16(offset, value, true);
        break;
      case 24:
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        break;
      case 32:
        view.setInt32(offset, value, true);
        break;
    }
  });
  return buffer;
}
