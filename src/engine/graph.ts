import type { FilterType, Patch } from '../core/types';
import { frameCount } from './frames';
import { generateNoise } from './noise';

/** Length of the fade at each end, in seconds (D-07). */
export const FADE_SECONDS = 0.002;

/**
 * Patches store Q as a plain number for every filter type, so 0.707 is
 * always the smooth setting. Web Audio reads Q in decibels for low-pass and
 * high-pass only, so those need converting.
 */
export function biquadQ(type: FilterType, q: number): number {
  return type === 'lowpass' || type === 'highpass' ? 20 * Math.log10(q) : q;
}

/**
 * Makes the patch's noise, or null if it has none. It always uses the export
 * sample rate, so the preview plays the same noise as the exported file. The
 * browser converts it to the device's rate.
 */
export function createNoiseBuffer(ctx: BaseAudioContext, patch: Patch): AudioBuffer | null {
  const { type, gain } = patch.noise;
  if (gain === 0) return null;
  const { sampleRate } = patch.export;
  const samples = generateNoise(type, frameCount(patch.duration, sampleRate), sampleRate, patch.seed);
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  return buffer;
}

/**
 * Builds the patch's graph, playing into `destination` from `startTime` to
 * `endTime` (in seconds on the context's clock). Returns the sources, which
 * all stop at `endTime`. Oscillators come first, because the end of a noise
 * buffer can be a fraction of a frame early.
 */
export function buildGraph(
  ctx: BaseAudioContext,
  patch: Patch,
  noiseBuffer: AudioBuffer | null,
  startTime: number,
  endTime: number,
  destination: AudioNode = ctx.destination,
): AudioScheduledSourceNode[] {
  const fade = ctx.createGain();
  fade.gain.setValueAtTime(0, startTime);
  fade.gain.linearRampToValueAtTime(1, startTime + FADE_SECONDS);
  fade.gain.setValueAtTime(1, endTime - FADE_SECONDS);
  fade.gain.linearRampToValueAtTime(0, endTime);
  fade.connect(destination);

  // Without a filter, the sources go straight to the fade, as before.
  let mix: AudioNode = fade;
  if (patch.filter) {
    const filter = ctx.createBiquadFilter();
    filter.type = patch.filter.type;
    filter.frequency.value = patch.filter.frequency;
    filter.Q.value = biquadQ(patch.filter.type, patch.filter.q);
    filter.connect(fade);
    mix = filter;
  }

  function addSource<T extends AudioScheduledSourceNode>(source: T, volume: number): T {
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(mix);
    source.start(startTime);
    source.stop(endTime);
    return source;
  }

  const sources: AudioScheduledSourceNode[] = patch.oscillators.map((settings) => {
    const oscillator = ctx.createOscillator();
    oscillator.type = settings.waveform;
    oscillator.frequency.value = settings.frequency;
    oscillator.detune.value = settings.detune;
    return addSource(oscillator, settings.gain);
  });

  if (noiseBuffer) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    sources.push(addSource(noise, patch.noise.gain));
  }
  return sources;
}
