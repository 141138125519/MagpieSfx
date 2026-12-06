import type { Patch } from '../core/types';
import { frameCount, peakOf } from './frames';
import { buildGraph, createNoiseBuffer } from './graph';

export interface RenderResult {
  samples: Float32Array;
  peak: number;
  /** Time spent in `startRendering()` only (spec section 10). */
  renderMs: number;
  /** Time spent creating the context and building the graph. */
  buildMs: number;
  /** Length of the rendered sound: frames / sample rate. */
  audioSeconds: number;
}

export async function renderOffline(patch: Patch): Promise<RenderResult> {
  const { sampleRate } = patch.export;
  const frames = frameCount(patch.duration, sampleRate);
  const audioSeconds = frames / sampleRate;
  const buildStarted = performance.now();
  const ctx = new OfflineAudioContext(1, frames, sampleRate);
  buildGraph(ctx, patch, createNoiseBuffer(ctx, patch), 0, audioSeconds);
  const renderStarted = performance.now();
  const buffer = await ctx.startRendering();
  const renderMs = performance.now() - renderStarted;
  const samples = buffer.getChannelData(0);
  return { samples, peak: peakOf(samples), renderMs, buildMs: renderStarted - buildStarted, audioSeconds };
}
