import type { Patch } from '../core/types';
import { frameCount, peakOf } from './frames';
import { buildGraph, createNoiseBuffer } from './graph';

export interface RenderResult {
  samples: Float32Array;
  peak: number;
  renderMs: number;
}

export async function renderOffline(patch: Patch): Promise<RenderResult> {
  const { sampleRate } = patch.export;
  const frames = frameCount(patch.duration, sampleRate);
  const started = performance.now();
  const ctx = new OfflineAudioContext(1, frames, sampleRate);
  buildGraph(ctx, patch, createNoiseBuffer(ctx, patch), 0, frames / sampleRate);
  const buffer = await ctx.startRendering();
  const renderMs = performance.now() - started;
  const samples = buffer.getChannelData(0);
  return { samples, peak: peakOf(samples), renderMs };
}
