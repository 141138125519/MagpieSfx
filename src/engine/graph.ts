import type { Patch } from '../core/types';

/** Length of the fade at each end, in seconds (D-07). */
export const FADE_SECONDS = 0.002;

/**
 * Builds the patch's graph, playing into `destination` from `startTime` to
 * `endTime` (in seconds on the context's clock). Returns the sources, which
 * all stop at `endTime`.
 */
export function buildGraph(
  ctx: BaseAudioContext,
  patch: Patch,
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

  return patch.oscillators.map((settings) => {
    const oscillator = ctx.createOscillator();
    oscillator.type = settings.waveform;
    oscillator.frequency.value = settings.frequency;
    oscillator.detune.value = settings.detune;
    const gain = ctx.createGain();
    gain.gain.value = settings.gain;
    oscillator.connect(gain).connect(fade);
    oscillator.start(startTime);
    oscillator.stop(endTime);
    return oscillator;
  });
}
