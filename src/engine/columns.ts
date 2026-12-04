/** Full scale plus a little room for rounding error (spec section 9.4). */
export const CLIPPING_PEAK = 1.0001;
/** Quieter than this counts as silent (spec section 9.4). */
export const SILENT_PEAK = 0.0001;

export interface Columns {
  min: Float32Array;
  max: Float32Array;
}

/**
 * The lowest and highest sample under each pixel column, so a peak is never
 * lost however many samples share a column (spec section 8.4). With more
 * columns than samples, a column shows the sample it falls on.
 */
export function columns(samples: Float32Array, width: number): Columns {
  const count = Math.max(0, Math.floor(width));
  const min = new Float32Array(count);
  const max = new Float32Array(count);
  const n = samples.length;
  if (n === 0) return { min, max };
  for (let x = 0; x < count; x++) {
    const start = Math.min(Math.floor((x * n) / count), n - 1);
    const end = Math.max(start + 1, Math.floor(((x + 1) * n) / count));
    let lo = samples[start]!;
    let hi = lo;
    for (let i = start + 1; i < end; i++) {
      const v = samples[i]!;
      if (v < lo) lo = v;
      else if (v > hi) hi = v;
    }
    min[x] = lo;
    max[x] = hi;
  }
  return { min, max };
}

/** The peak in decibels, rounded to 0.1 dB, or null for a silent sound. */
export function peakDb(peak: number): number | null {
  if (peak < SILENT_PEAK) return null;
  const db = Math.round(20 * Math.log10(peak) * 10) / 10;
  return db === 0 ? 0 : db; // No "-0.0".
}

/** For the readout, such as "Peak -3.1 dB" or "Silent". */
export function peakText(peak: number): string {
  const db = peakDb(peak);
  if (db === null) return 'Silent';
  return `Peak ${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

/** For screen readers, such as "peak minus 3.1 decibels" or "silent". */
export function peakSpoken(peak: number): string {
  const db = peakDb(peak);
  if (db === null) return 'silent';
  const sign = db < 0 ? 'minus ' : db > 0 ? 'plus ' : '';
  return `peak ${sign}${Math.abs(db).toFixed(1)} decibels`;
}

/** The readout under the waveform, such as "Length 0.50 s · Peak -3.1 dB". */
export const readoutText = (seconds: number, peak: number) => `Length ${seconds.toFixed(2)} s · ${peakText(peak)}`;

/** The waveform's label, such as "Waveform, 0.50 seconds, peak minus 3.1 decibels". */
export const waveformLabel = (seconds: number, peak: number) =>
  `Waveform, ${seconds.toFixed(2)} seconds, ${peakSpoken(peak)}`;
