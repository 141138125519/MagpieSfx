import type { BitDepth } from '../core/types';

const HEADER_BYTES = 44;

/** Encodes mono PCM. Only 16-bit exists so far; other depths arrive with FR-13. */
export function encodeWav(samples: Float32Array, sampleRate: number, bitDepth: BitDepth): ArrayBuffer {
  if (bitDepth !== 16) throw new Error(`${bitDepth}-bit export is not available yet`);
  const bytesPerSample = bitDepth / 8;
  const dataBytes = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);

  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);

  samples.forEach((sample, i) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(HEADER_BYTES + i * bytesPerSample, Math.round(clamped * 32767), true);
  });
  return buffer;
}
