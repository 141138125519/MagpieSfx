/** Rounded, not rounded up: 0.07 * 44100 is 3087.0000000000005 in JavaScript. */
export function frameCount(duration: number, sampleRate: number): number {
  return Math.round(duration * sampleRate);
}

export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}
