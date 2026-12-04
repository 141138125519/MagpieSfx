/** Per-field defaults. The whole default patch is presets/default.magpiesfx.json. */
export const DEFAULTS = {
  name: 'Untitled',
  seed: 1,
  detune: 0,
  gain: 1,
  /** For an oscillator added on the page. Lower than `gain`, so it rarely distorts the sound. */
  addedOscillator: { waveform: 'sine', frequency: 440, detune: 0, gain: 0.2 },
  filterQ: 0.707,
  /** For a filter turned on for the first time. */
  addedFilter: { type: 'lowpass', frequency: 2000, q: 0.707 },
  noiseType: 'white',
  noiseGain: 0,
} as const;
