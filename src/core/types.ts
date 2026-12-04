export const WAVEFORMS = ['sine', 'square', 'sawtooth', 'triangle'] as const;
export const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass', 'notch'] as const;
export const NOISE_TYPES = ['white', 'pink', 'brown'] as const;
export const SAMPLE_RATES = [8000, 11025, 22050, 44100, 48000, 96000] as const;
export const EFFECT_TYPES = ['distortion', 'delay', 'reverb'] as const;
export const MODULATION_SOURCES = ['lfo', 'envelope'] as const;
export const BIT_DEPTHS = [8, 16, 24, 32] as const;

export type Waveform = (typeof WAVEFORMS)[number];
export type NoiseType = (typeof NOISE_TYPES)[number];
export type FilterType = (typeof FILTER_TYPES)[number];
export type SampleRate = (typeof SAMPLE_RATES)[number];
export type BitDepth = (typeof BIT_DEPTHS)[number];
export type EffectType = (typeof EFFECT_TYPES)[number];

export interface Oscillator {
  waveform: Waveform;
  frequency: number;
  detune: number;
  gain: number;
}

export type Modulator =
  | { source: 'lfo'; target: string; waveform: Waveform; rate: number; depth: number }
  | {
      source: 'envelope';
      target: string;
      attack: number;
      decay: number;
      sustain: number;
      release: number;
      depth: number;
    };

export type Lfo = Extract<Modulator, { source: 'lfo' }>;
export type Envelope = Extract<Modulator, { source: 'envelope' }>;

export type Effect =
  | { type: 'distortion'; amount: number; mix: number }
  | { type: 'delay'; time: number; feedback: number; mix: number }
  | { type: 'reverb'; decay: number; mix: number };

export interface Patch {
  schemaVersion: 1;
  name: string;
  appVersion?: string;
  seed: number;
  /** Seconds. */
  duration: number;
  export: { sampleRate: SampleRate; bitDepth: BitDepth };
  oscillators: Oscillator[];
  noise: { type: NoiseType; gain: number };
  filter?: { type: FilterType; frequency: number; q: number };
  modulation: Modulator[];
  effects: Effect[];
}
