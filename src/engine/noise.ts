import { mulberry32 } from '../core/prng';
import type { NoiseType } from '../core/types';
import { peakOf } from './frames';

/** Below this, brown noise stops getting louder, so it cannot drift away from zero. */
const BROWN_CORNER_HZ = 20;

/** Makes noise with a peak of 1. The same arguments always give the same noise. */
export function generateNoise(
  type: NoiseType,
  frames: number,
  sampleRate: number,
  seed: number,
): Float32Array<ArrayBuffer> {
  const random = mulberry32(seed);
  const white = () => random() * 2 - 1;
  const next = type === 'white' ? white : type === 'pink' ? pinkFilter(white) : brownFilter(white, sampleRate);

  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) samples[i] = next();

  // Deep noise can sit off-centre, which wastes volume and can thump.
  if (type !== 'white') {
    const mean = samples.reduce((sum, x) => sum + x, 0) / frames;
    for (let i = 0; i < frames; i++) samples[i]! -= mean;
  }
  const peak = peakOf(samples);
  if (peak > 0) for (let i = 0; i < frames; i++) samples[i]! /= peak;
  return samples;
}

/** Paul Kellet's pink noise filter. */
function pinkFilter(white: () => number): () => number {
  let [b0, b1, b2, b3, b4, b5, b6] = [0, 0, 0, 0, 0, 0, 0];
  return () => {
    const w = white();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    return pink;
  };
}

/** A running sum that slowly leaks back towards zero. */
function brownFilter(white: () => number, sampleRate: number): () => number {
  const leak = Math.exp((-2 * Math.PI * BROWN_CORNER_HZ) / sampleRate);
  let sum = 0;
  return () => (sum = sum * leak + white());
}
