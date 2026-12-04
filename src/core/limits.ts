export interface Limit {
  min: number;
  max: number;
  unit: string;
}

export const LIMITS = {
  duration: { min: 0.01, max: 5, unit: 's' },
  frequency: { min: 20, max: 20000, unit: 'Hz' },
  detune: { min: -1200, max: 1200, unit: 'cents' },
  gain: { min: 0, max: 1, unit: '' },
  q: { min: 0.1, max: 20, unit: '' },
  lfoRate: { min: 0.1, max: 50, unit: 'Hz' },
  lfoDepth: { min: 0, max: 1, unit: '' },
  envTime: { min: 0, max: 5, unit: 's' },
  sustain: { min: 0, max: 1, unit: '' },
  envDepth: { min: 0, max: 10, unit: '' },
  amount: { min: 0, max: 1, unit: '' },
  mix: { min: 0, max: 1, unit: '' },
  /** The minimum keeps the feedback loop above Web Audio's 128-frame limit (spec section 4.3). */
  delayTime: { min: 0.02, max: 1, unit: 's' },
  feedback: { min: 0, max: 0.95, unit: '' },
  reverbDecay: { min: 0.1, max: 5, unit: 's' },
} as const satisfies Record<string, Limit>;

export const NAME_MAX_LENGTH = 60;
export const SEED_MAX = 4294967295;
export const MAX_OSCILLATORS = 4;
export const MAX_MODULATORS = 8;
export const MAX_EFFECTS = 6;
