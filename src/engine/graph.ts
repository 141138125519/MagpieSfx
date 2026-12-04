import type { Effect, Envelope, FilterType, Lfo, Patch } from '../core/types';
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

/** Points in the distortion curve. Odd, so the middle point maps silence to silence. */
const CURVE_POINTS = 2049;

/**
 * The distortion curve: tanh(k·x) / tanh(k) with k = 50 × amount (D-29).
 * At amount 0 it is a straight line, so the sound passes through unchanged.
 */
export function distortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = 50 * amount;
  const curve = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) {
    const x = (2 * i) / (CURVE_POINTS - 1) - 1;
    curve[i] = k === 0 ? x : Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

/** ln(1000): a reverb dies away by 60 dB over its decay time. */
const MINUS_60_DB = Math.log(1000);

/**
 * A reverb's impulse response: white noise dying away by 60 dB over `decay`
 * seconds, scaled so the reverb is about as loud as the plain sound (D-30).
 */
export function reverbImpulse(decay: number, sampleRate: number, seed: number): Float32Array<ArrayBuffer> {
  const frames = Math.max(1, Math.round(decay * sampleRate));
  const samples = generateNoise('white', frames, sampleRate, seed);
  let energy = 0;
  for (let i = 0; i < frames; i++) {
    samples[i]! *= Math.exp((-MINUS_60_DB * i) / (decay * sampleRate));
    energy += samples[i]! ** 2;
  }
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0;
  const impulse = new Float32Array(frames);
  for (let i = 0; i < frames; i++) impulse[i] = samples[i]! * scale;
  return impulse;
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
 * buffer can be a fraction of a frame early. LFOs come last.
 */
export function buildGraph(
  ctx: BaseAudioContext,
  patch: Patch,
  noiseBuffer: AudioBuffer | null,
  startTime: number,
  endTime: number,
  destination: AudioNode = ctx.destination,
): AudioScheduledSourceNode[] {
  const lfoSources: OscillatorNode[] = [];
  const lfosFor = (target: string) => patch.modulation.filter((m): m is Lfo => m.source === 'lfo' && m.target === target);
  const envelopeFor = (target: string) =>
    patch.modulation.find((m): m is Envelope => m.source === 'envelope' && m.target === target);
  const modulated = (target: string) => patch.modulation.some((m) => m.target === target);

  /**
   * Moves `param` along the envelope's shape, from `low` (silent, or the
   * base value) up to `high` and back (spec section 5.2).
   */
  function envelope(param: AudioParam, settings: Envelope, low: number, high: number) {
    const { attack, decay, sustain, release } = settings;
    const held = low + (high - low) * sustain;
    const points: [number, number][] = [
      [startTime + attack, high],
      [startTime + attack + decay, held],
      [endTime - release, held],
      [endTime, low],
    ];
    param.setValueAtTime(low, startTime);
    // The end can be a fraction of a frame before `duration`, so times never go backwards.
    let time = startTime;
    for (const [at, value] of points) {
      time = Math.max(time, at);
      param.linearRampToValueAtTime(value, time);
    }
  }

  /** An LFO's wave, between -1 and 1 times `scale`. */
  function lfo(settings: Lfo, scale: number): GainNode {
    const oscillator = ctx.createOscillator();
    oscillator.type = settings.waveform;
    oscillator.frequency.value = settings.rate;
    const depth = ctx.createGain();
    depth.gain.value = scale;
    oscillator.connect(depth);
    oscillator.start(startTime);
    oscillator.stop(endTime);
    lfoSources.push(oscillator);
    return depth;
  }

  /**
   * A volume: the base value, then one stage per LFO that multiplies by
   * (1 + depth × lfo), so the stages multiply together (D-11). Returns its input.
   */
  function volume(target: string, base: number, output: AudioNode): GainNode {
    const input = ctx.createGain();
    input.gain.value = base;
    let last: AudioNode = input;
    const shape = envelopeFor(target);
    if (shape) {
      const stage = ctx.createGain();
      envelope(stage.gain, shape, 0, 1);
      last = last.connect(stage);
    }
    for (const settings of lfosFor(target)) {
      const stage = ctx.createGain();
      lfo(settings, settings.depth).connect(stage.gain);
      last = last.connect(stage);
    }
    last.connect(output);
    return input;
  }

  /**
   * A pitch or cutoff: an envelope moves it from base to base × (1 + depth)
   * and back, and each LFO adds base × depth × lfo to it (spec section 5.2).
   */
  function vary(param: AudioParam, target: string, base: number) {
    const shape = envelopeFor(target);
    if (shape) envelope(param, shape, base, base * (1 + shape.depth));
    for (const settings of lfosFor(target)) lfo(settings, base * settings.depth).connect(param);
  }

  const fade = ctx.createGain();
  fade.gain.setValueAtTime(0, startTime);
  fade.gain.linearRampToValueAtTime(1, startTime + FADE_SECONDS);
  fade.gain.setValueAtTime(1, endTime - FADE_SECONDS);
  fade.gain.linearRampToValueAtTime(0, endTime);
  fade.connect(destination);

  // The master volume is always 1, so it is only built when something modulates it.
  const master: AudioNode = modulated('master.gain') ? volume('master.gain', 1, fade) : fade;

  /**
   * One effect between `output` and what comes before it. Mix is a
   * crossfade: the plain sound at 1 - mix, the effect at mix (D-29).
   * Returns its input.
   */
  function effect(settings: Effect, index: number, output: AudioNode): AudioNode {
    const input = ctx.createGain();
    const dry = ctx.createGain();
    dry.gain.value = 1 - settings.mix;
    input.connect(dry).connect(output);
    const wet = ctx.createGain();
    wet.gain.value = settings.mix;
    wet.connect(output);
    switch (settings.type) {
      case 'distortion': {
        const shaper = ctx.createWaveShaper();
        shaper.curve = distortionCurve(settings.amount);
        shaper.oversample = '4x';
        input.connect(shaper).connect(wet);
        break;
      }
      case 'delay': {
        // Web Audio needs at least 128 frames in a loop, so time is at least 0.02 s (spec section 4.3).
        const delay = ctx.createDelay(1);
        delay.delayTime.value = settings.time;
        const feedback = ctx.createGain();
        feedback.gain.value = settings.feedback;
        input.connect(delay).connect(wet);
        delay.connect(feedback).connect(delay);
        break;
      }
      case 'reverb': {
        // Made at the context's rate, which the ConvolverNode requires (D-30).
        // Each reverb has its own seed, so two reverbs don't sound alike.
        const impulse = reverbImpulse(settings.decay, ctx.sampleRate, (patch.seed + 1 + index) >>> 0);
        const buffer = ctx.createBuffer(1, impulse.length, ctx.sampleRate);
        buffer.copyToChannel(impulse, 0);
        const reverb = ctx.createConvolver();
        reverb.normalize = false;
        reverb.buffer = buffer;
        input.connect(reverb).connect(wet);
        break;
      }
    }
    return input;
  }

  // Effects run in patch order, so they are built backwards from the master volume.
  const effects = patch.effects.reduceRight<AudioNode>((output, settings, i) => effect(settings, i, output), master);

  // Without a filter or effects, the sources go straight to the master volume, as before.
  let mix: AudioNode = effects;
  if (patch.filter) {
    const filter = ctx.createBiquadFilter();
    filter.type = patch.filter.type;
    filter.frequency.value = patch.filter.frequency;
    filter.Q.value = biquadQ(patch.filter.type, patch.filter.q);
    vary(filter.frequency, 'filter.frequency', patch.filter.frequency);
    filter.connect(effects);
    mix = filter;
  }

  function addSource<T extends AudioScheduledSourceNode>(source: T, target: string, base: number): T {
    source.connect(volume(target, base, mix));
    source.start(startTime);
    source.stop(endTime);
    return source;
  }

  const sources: AudioScheduledSourceNode[] = patch.oscillators.map((settings, i) => {
    const oscillator = ctx.createOscillator();
    oscillator.type = settings.waveform;
    oscillator.frequency.value = settings.frequency;
    oscillator.detune.value = settings.detune;
    vary(oscillator.frequency, `oscillators.${i}.frequency`, settings.frequency);
    return addSource(oscillator, `oscillators.${i}.gain`, settings.gain);
  });

  if (noiseBuffer) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    sources.push(addSource(noise, 'noise.gain', patch.noise.gain));
  }
  return [...sources, ...lfoSources];
}
