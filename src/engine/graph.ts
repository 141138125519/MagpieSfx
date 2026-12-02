import type { Patch } from '../core/types';

/** Length of the fade at each end, in seconds (D-07). */
export const FADE_SECONDS = 0.002;

/** Builds the patch's graph. `endTime` is when the sound finishes, in seconds. */
export function buildGraph(ctx: BaseAudioContext, patch: Patch, endTime: number): void {
  const fade = ctx.createGain();
  fade.gain.setValueAtTime(0, 0);
  fade.gain.linearRampToValueAtTime(1, FADE_SECONDS);
  fade.gain.setValueAtTime(1, endTime - FADE_SECONDS);
  fade.gain.linearRampToValueAtTime(0, endTime);
  fade.connect(ctx.destination);

  for (const settings of patch.oscillators) {
    const oscillator = ctx.createOscillator();
    oscillator.type = settings.waveform;
    oscillator.frequency.value = settings.frequency;
    oscillator.detune.value = settings.detune;
    const gain = ctx.createGain();
    gain.gain.value = settings.gain;
    oscillator.connect(gain).connect(fade);
    oscillator.start(0);
    oscillator.stop(endTime);
  }
}
