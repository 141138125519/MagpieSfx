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
  /** For an effect added on the page: clearly heard, but not overwhelming (D-28). */
  addedEffects: {
    distortion: { type: 'distortion', amount: 0.3, mix: 0.5 },
    delay: { type: 'delay', time: 0.15, feedback: 0.3, mix: 0.3 },
    reverb: { type: 'reverb', decay: 1, mix: 0.3 },
  },
  lfoWaveform: 'sine',
  envelopeDepth: 1,
  /** For an LFO added on the page: a light vibrato on the first oscillator (D-25). */
  addedLfo: { source: 'lfo', target: 'oscillators.0.frequency', waveform: 'sine', rate: 6, depth: 0.02 },
  /** For an envelope added on the page: a short fade in and out (D-26). The times shrink to fit a short sound. */
  addedEnvelope: { source: 'envelope', target: 'master.gain', attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.1, depth: 1 },
} as const;
