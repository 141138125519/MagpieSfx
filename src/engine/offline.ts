import type { Patch } from '../core/types';
import { buildGraph } from './graph';

export interface RenderResult {
  samples: Float32Array;
  peak: number;
  renderMs: number;
}

/** Rounded, not rounded up: 0.07 * 44100 is 3087.0000000000005 in JavaScript. */
export function frameCount(duration: number, sampleRate: number): number {
  return Math.round(duration * sampleRate);
}

export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}

export async function renderOffline(patch: Patch): Promise<RenderResult> {
  const { sampleRate } = patch.export;
  const frames = frameCount(patch.duration, sampleRate);
  const ctx = new OfflineAudioContext(1, frames, sampleRate);
  buildGraph(ctx, patch, 0, frames / sampleRate);
  const started = performance.now();
  const buffer = await ctx.startRendering();
  const renderMs = performance.now() - started;
  const samples = buffer.getChannelData(0);
  return { samples, peak: peakOf(samples), renderMs };
}
