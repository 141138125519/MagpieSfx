import type { BitDepth } from '../core/types';

/**
 * Timings and audio device details for the Diagnostics panel (FR-15, spec
 * section 10). Kept in memory only: never saved, never sent anywhere (BR-07).
 * Each function returns a new object, so the screen sees every change.
 */

/** What a render was for (D-50). */
export type RenderKind = 'waveform' | 'play' | 'export';

/** The timing parts of a render result. */
export interface RenderTimes {
  buildMs: number;
  renderMs: number;
  audioSeconds: number;
}

export interface LastRender extends RenderTimes {
  kind: RenderKind;
  /** Seconds of sound per second of rendering. Null when the render took no measurable time. */
  realtimeRatio: number | null;
}

export interface LastExport {
  /** The export's own render, in `startRendering()`. */
  renderMs: number;
  encodeMs: number;
  fileKB: number;
  sampleRate: number;
  bitDepth: BitDepth;
}

/** From pressing Play to the sound being due to start (D-49). */
export interface LastPlay {
  delayMs: number;
  /** True when Play used the waveform's render instead of rendering again. */
  reused: boolean;
}

export interface LiveContext {
  sampleRate: number;
  /** Null where the browser doesn't provide it. */
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
}

export interface Timing {
  name: string;
  ms: number;
}

export interface Diagnostics {
  /** Null until Play first starts the audio. */
  liveContext: LiveContext | null;
  lastRender: LastRender | null;
  lastExport: LastExport | null;
  lastPlay: LastPlay | null;
  /** Newest first. */
  recent: readonly Timing[];
}

export const RECENT_LIMIT = 10;

export const EMPTY_DIAGNOSTICS: Diagnostics = {
  liveContext: null,
  lastRender: null,
  lastExport: null,
  lastPlay: null,
  recent: [],
};

const withTiming = (recent: readonly Timing[], name: string, ms: number) => [{ name, ms }, ...recent].slice(0, RECENT_LIMIT);

export function withRender(d: Diagnostics, kind: RenderKind, { buildMs, renderMs, audioSeconds }: RenderTimes): Diagnostics {
  const realtimeRatio = renderMs > 0 ? (audioSeconds * 1000) / renderMs : null;
  return {
    ...d,
    lastRender: { kind, buildMs, renderMs, audioSeconds, realtimeRatio },
    recent: withTiming(d.recent, `${kind} render`, renderMs),
  };
}

export function withExport(
  d: Diagnostics,
  { renderMs, encodeMs, bytes, sampleRate, bitDepth }: { renderMs: number; encodeMs: number; bytes: number; sampleRate: number; bitDepth: BitDepth },
): Diagnostics {
  return { ...d, lastExport: { renderMs, encodeMs, fileKB: bytes / 1024, sampleRate, bitDepth } };
}

export function withPlay(d: Diagnostics, delayMs: number, reused: boolean): Diagnostics {
  return { ...d, lastPlay: { delayMs, reused }, recent: withTiming(d.recent, 'play start', delayMs) };
}

/** Latencies are given in seconds, as the AudioContext reports them, or undefined if missing. */
export function withLiveContext(
  d: Diagnostics,
  { sampleRate, baseLatency, outputLatency }: { sampleRate: number; baseLatency?: number; outputLatency?: number },
): Diagnostics {
  const ms = (seconds: number | undefined) => (typeof seconds === 'number' && Number.isFinite(seconds) ? seconds * 1000 : null);
  return { ...d, liveContext: { sampleRate, baseLatencyMs: ms(baseLatency), outputLatencyMs: ms(outputLatency) } };
}

/** The JSON that Copy as JSON writes (spec section 10). */
export function snapshot(d: Diagnostics, app: string, userAgent: string) {
  return {
    app,
    userAgent,
    liveContext: d.liveContext,
    lastRender: d.lastRender && {
      kind: d.lastRender.kind,
      buildMs: round(d.lastRender.buildMs),
      renderMs: round(d.lastRender.renderMs),
      audioSeconds: d.lastRender.audioSeconds,
      realtimeRatio: d.lastRender.realtimeRatio === null ? null : round(d.lastRender.realtimeRatio),
    },
    lastExport: d.lastExport && {
      ...d.lastExport,
      renderMs: round(d.lastExport.renderMs),
      encodeMs: round(d.lastExport.encodeMs),
      fileKB: round(d.lastExport.fileKB),
    },
    lastPlay: d.lastPlay && { ...d.lastPlay, delayMs: round(d.lastPlay.delayMs) },
    recent: d.recent.map(({ name, ms }) => ({ name, ms: round(ms) })),
  };
}

export const snapshotJson = (d: Diagnostics, app: string, userAgent: string) =>
  JSON.stringify(snapshot(d, app, userAgent), null, 2);

/** Two decimal places, enough for timings and not noisy. */
const round = (n: number) => Math.round(n * 100) / 100;

/** One decimal place, as the panel shows numbers. */
export const oneDecimal = (n: number) => n.toFixed(1);
export const formatMs = (ms: number | null) => (ms === null ? 'n/a' : `${oneDecimal(ms)} ms`);
