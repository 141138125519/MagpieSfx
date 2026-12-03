import type { Patch } from '../core/types';
import { buildGraph, createNoiseBuffer, FADE_SECONDS } from './graph';

/** The browser could not create an AudioContext. */
export class AudioInitError extends Error {
  override name = 'AudioInitError';
}

/** The browser would not let the AudioContext start. */
export class AudioBlockedError extends Error {
  override name = 'AudioBlockedError';
}

/**
 * Changes are scheduled slightly ahead. The audio thread runs ahead of
 * `currentTime`, so a fade scheduled for "now" could be skipped and click.
 */
const LOOKAHEAD_SECONDS = 0.03;

/** Some browsers leave resume() waiting for ever instead of rejecting it. */
const RESUME_TIMEOUT_MS = 3000;

interface Voice {
  sources: AudioScheduledSourceNode[];
  output: GainNode;
}

/** Plays one sound at a time through the speakers. */
export class LivePlayer {
  #ctx: AudioContext | null = null;
  #voice: Voice | null = null;
  /** Goes up on every play and stop, so a slow start can tell it is out of date. */
  #token = 0;

  /**
   * Replaces anything already playing. Resolves once the sound is scheduled.
   * `onEnded` is called when it finishes by itself, not when it is stopped or replaced.
   */
  async play(patch: Patch, onEnded: () => void): Promise<void> {
    this.stop();
    const token = this.#token;
    const ctx = this.#context();
    if (ctx.state !== 'running') {
      try {
        await resume(ctx);
      } catch (error) {
        if (token !== this.#token) return; // Stopped while waiting, so there is nothing to report.
        throw error;
      }
    }
    if (token !== this.#token) return;

    // Made before the start time is chosen, so slow noise cannot use up the head start.
    const noiseBuffer = createNoiseBuffer(ctx, patch);
    const output = ctx.createGain();
    output.connect(ctx.destination);
    const startTime = ctx.currentTime + LOOKAHEAD_SECONDS;
    const sources = buildGraph(ctx, patch, noiseBuffer, startTime, startTime + patch.duration, output);
    const voice = { sources, output };
    this.#voice = voice;
    sources[0]?.addEventListener('ended', () => {
      output.disconnect();
      if (this.#voice !== voice) return;
      this.#voice = null;
      onEnded();
    });
  }

  /** Fades out quickly, because cutting a sound off dead makes a click. */
  stop(): void {
    this.#token++;
    const voice = this.#voice;
    if (!voice || !this.#ctx) return;
    this.#voice = null;
    const fadeStart = this.#ctx.currentTime + LOOKAHEAD_SECONDS;
    voice.output.gain.setValueAtTime(1, fadeStart);
    voice.output.gain.linearRampToValueAtTime(0, fadeStart + FADE_SECONDS);
    // The fade node is already silent past the planned end, so stopping later than that is harmless.
    for (const source of voice.sources) source.stop(fadeStart + FADE_SECONDS);
  }

  #context(): AudioContext {
    if (!this.#ctx || this.#ctx.state === 'closed') {
      try {
        this.#ctx = new AudioContext();
      } catch (error) {
        throw new AudioInitError(error instanceof Error ? error.message : String(error), { cause: error });
      }
    }
    return this.#ctx;
  }
}

async function resume(ctx: AudioContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, RESUME_TIMEOUT_MS);
  });
  try {
    await Promise.race([ctx.resume(), timeout]);
  } catch (error) {
    throw new AudioBlockedError(error instanceof Error ? error.message : String(error), { cause: error });
  } finally {
    clearTimeout(timer);
  }
  if (ctx.state !== 'running') throw new AudioBlockedError(`Audio is ${ctx.state}.`);
}
