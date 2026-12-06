import type { Patch } from '../core/types';
import { FADE_SECONDS } from './graph';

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
export const LOOKAHEAD_SECONDS = 0.03;

/** Some browsers leave resume() waiting for ever instead of rejecting it. */
const RESUME_TIMEOUT_MS = 3000;

interface Voice {
  source: AudioBufferSourceNode;
  output: GainNode;
}

/** A sound rendered at the export sample rate, already rounded to the bit depth. */
export interface RenderedSound {
  samples: Float32Array<ArrayBuffer>;
  sampleRate: number;
}

/** The audio device's details, for the Diagnostics panel. Latencies are in seconds. */
export interface LiveInfo {
  sampleRate: number;
  baseLatency?: number;
  outputLatency?: number;
}

/** What Play plays: the patch, and its sound once it has been rendered. */
export interface PlayRequest {
  patch: Patch;
  sound: Promise<RenderedSound>;
}

/**
 * Plays one sound at a time through the speakers. Since FR-13 it plays the
 * rendered sound, so Play sounds like the export (D-46). The browser
 * converts the export sample rate to the sound card's.
 */
export class LivePlayer {
  #ctx: AudioContext | null = null;
  #voice: Voice | null = null;
  /** Goes up on every play and stop, so a slow start can tell it is out of date. */
  #token = 0;

  /**
   * Replaces anything already playing. Resolves true once the sound is
   * scheduled, or false if it was stopped or replaced first.
   * `onEnded` is called when it finishes by itself, not when it is stopped or replaced.
   * Audio is started before waiting for the sound, while the click still counts
   * as the user's. A sound that fails to render rejects with its own error.
   */
  async play({ sound }: PlayRequest, onEnded: () => void): Promise<boolean> {
    this.stop();
    const token = this.#token;
    const ctx = this.#context();
    if (ctx.state !== 'running') {
      try {
        await resume(ctx);
      } catch (error) {
        if (token !== this.#token) return false; // Stopped while waiting, so there is nothing to report.
        throw error;
      }
    }
    if (token !== this.#token) return false;
    let rendered: RenderedSound;
    try {
      rendered = await sound;
    } catch (error) {
      if (token !== this.#token) return false;
      throw error;
    }
    if (token !== this.#token) return false;

    const buffer = ctx.createBuffer(1, rendered.samples.length, rendered.sampleRate);
    buffer.copyToChannel(rendered.samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const output = ctx.createGain();
    source.connect(output);
    output.connect(ctx.destination);
    source.start(ctx.currentTime + LOOKAHEAD_SECONDS);
    const voice = { source, output };
    this.#voice = voice;
    source.addEventListener('ended', () => {
      output.disconnect();
      if (this.#voice !== voice) return;
      this.#voice = null;
      onEnded();
    });
    return true;
  }

  /** The audio device's sample rate and latencies, or null before Play first starts audio. */
  info(): LiveInfo | null {
    const ctx = this.#ctx;
    if (!ctx) return null;
    // Older browsers lack one or both latencies.
    const { baseLatency, outputLatency } = ctx as Partial<Pick<AudioContext, 'baseLatency' | 'outputLatency'>>;
    return { sampleRate: ctx.sampleRate, baseLatency, outputLatency };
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
    // The fade node is already silent past the sound's end, so stopping later than that is harmless.
    voice.source.stop(fadeStart + FADE_SECONDS);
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
