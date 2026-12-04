import { LIMITS } from '../core/limits';
import { mulberry32 } from '../core/prng';
import type { Effect, Envelope, Lfo, Modulator, Oscillator, Patch, Waveform } from '../core/types';
import { roundFrequency, roundQ, roundRate } from '../ui/numbers';

/** The kinds of sound Randomise makes (D-35). */
export const RANDOM_KINDS = ['blip', 'laser', 'jump', 'hit', 'wobble'] as const;
export type RandomKind = (typeof RANDOM_KINDS)[number];

/** All oscillator and noise volumes together stay at or below this (spec section 5.4). */
export const RANDOM_GAIN_SUM = 0.8;
/** Oscillator frequencies are picked from this range (spec section 5.4). */
const FREQ = { min: 55, max: 2000 };
/** A pitch or cutoff envelope never sweeps past this share of the Nyquist limit. */
const NYQUIST_SHARE = 0.9;
/** Keeps resonant filter peaks tame. */
const MAX_Q = 5;

type Sound = Pick<Patch, 'oscillators' | 'noise' | 'filter' | 'modulation' | 'effects'>;

interface Tools {
  between: (min: number, max: number) => number;
  logBetween: (min: number, max: number) => number;
  chance: (p: number) => boolean;
  pick: <T>(list: readonly T[]) => T;
  /** Envelope times from shares of the sound's length; they always fit. */
  times: (attack: number, decay: number, release: number) => Pick<Envelope, 'attack' | 'decay' | 'release'>;
  /** The largest depth that keeps a sweep from `base` below the Nyquist limit. */
  maxDepth: (base: number) => number;
  duration: number;
  nyquist: number;
}

const two = (v: number) => Math.round(v * 100) / 100;
const floorTwo = (v: number) => Math.floor(v * 100) / 100;
const floorMs = (v: number) => Math.floor(v * 1000) / 1000;

function envelope(target: string, t: Tools, shares: [number, number, number], sustain: number, depth = 1): Envelope {
  return { source: 'envelope', target, ...t.times(...shares), sustain: two(sustain), depth };
}

/** A pitch or cutoff envelope, its depth kept in range. */
function sweep(target: string, base: number, t: Tools, shares: [number, number, number], sustain: number, depth: number): Envelope {
  const limited = Math.floor(Math.min(depth, t.maxDepth(base)) * 10) / 10;
  return envelope(target, t, shares, sustain, Math.max(0, limited));
}

function osc(waveform: Waveform, frequency: number): Oscillator {
  return { waveform, frequency: roundFrequency(frequency), detune: 0, gain: 1 };
}

const quiet: Sound['noise'] = { type: 'white', gain: 0 };

/** Short beeps and pickups: a quick decay, sometimes a step up in pitch. */
function blip(t: Tools): Sound {
  const o = osc(t.pick(['square', 'triangle'] as const), t.logBetween(400, 1500));
  const modulation: Modulator[] = [envelope('master.gain', t, [t.between(0, 0.02), t.between(0.3, 0.7), 0.2], t.between(0, 0.3))];
  if (t.chance(0.5)) modulation.push(sweep('oscillators.0.frequency', o.frequency, t, [t.between(0.1, 0.25), 0, 0], 1, t.between(0.25, 1)));
  return { oscillators: [o], noise: quiet, modulation, effects: t.chance(0.25) ? [delay(t)] : [] };
}

/** Lasers and zaps: pitch falls fast from high above the base. */
function laser(t: Tools): Sound {
  const o = osc(t.pick(['sawtooth', 'square'] as const), t.logBetween(150, 900));
  return {
    oscillators: [o],
    noise: quiet,
    modulation: [
      envelope('master.gain', t, [0, t.between(0.6, 1), 0], 0),
      sweep('oscillators.0.frequency', o.frequency, t, [0, t.between(0.4, 1), 0], 0, t.between(2, 6)),
    ],
    effects: t.chance(0.25) ? [distortion(t)] : [],
  };
}

/** Jumps and power-ups: pitch rises over most of the sound. */
function jump(t: Tools): Sound {
  const o = osc(t.pick(['square', 'sine', 'triangle'] as const), t.logBetween(110, 500));
  return {
    oscillators: [o],
    noise: quiet,
    modulation: [
      envelope('master.gain', t, [t.between(0, 0.05), t.between(0.3, 0.5), t.between(0.1, 0.3)], t.between(0.3, 0.8)),
      sweep('oscillators.0.frequency', o.frequency, t, [t.between(0.5, 0.9), 0, 0], 1, t.between(0.5, 2)),
    ],
    effects: t.chance(0.25) ? [delay(t)] : [],
  };
}

/** Hits and explosions: filtered noise that darkens, sometimes with a low thump. */
function hit(t: Tools): Sound {
  const cutoff = roundFrequency(t.logBetween(150, 800));
  const modulation: Modulator[] = [
    envelope('master.gain', t, [0, t.between(0.5, 1), 0], 0),
    sweep('filter.frequency', cutoff, t, [0, t.between(0.3, 0.9), 0], 0, t.between(3, 10)),
  ];
  const oscillators: Oscillator[] = [];
  let noiseShare = 1;
  if (t.chance(0.5)) {
    const thump = osc('sine', t.logBetween(FREQ.min, 150));
    oscillators.push(thump);
    modulation.push(sweep('oscillators.0.frequency', thump.frequency, t, [0, t.between(0.2, 0.5), 0], 0, t.between(1, 3)));
    noiseShare = t.between(0.6, 0.8);
  } else {
    // Every patch needs an oscillator, so a silent one keeps it valid.
    oscillators.push({ ...osc('sine', FREQ.min), gain: 0 });
  }
  return {
    oscillators,
    noise: { type: t.pick(['white', 'brown'] as const), gain: noiseShare },
    filter: { type: 'lowpass', frequency: cutoff, q: roundQ(t.between(0.5, 3)) },
    modulation,
    effects: t.chance(0.25) ? [reverb(t)] : [],
  };
}

/** Alarms and wobbles: an LFO on pitch. */
function wobble(t: Tools): Sound {
  const o = osc(t.pick(['sine', 'square', 'sawtooth', 'triangle'] as const), t.logBetween(200, 1200));
  const lfo: Lfo = {
    source: 'lfo',
    target: 'oscillators.0.frequency',
    waveform: t.pick(['sine', 'square', 'triangle'] as const),
    rate: roundRate(t.between(3, 15)),
    depth: two(t.between(0.05, 0.4)),
  };
  return {
    oscillators: [o],
    noise: quiet,
    modulation: [envelope('master.gain', t, [t.between(0, 0.1), t.between(0.1, 0.2), t.between(0.1, 0.3)], t.between(0.6, 1)), lfo],
    effects: t.chance(0.25) ? [t.chance(0.5) ? distortion(t) : reverb(t)] : [],
  };
}

const distortion = (t: Tools): Effect => ({ type: 'distortion', amount: two(t.between(0.2, 0.6)), mix: two(t.between(0.3, 0.7)) });
const delay = (t: Tools): Effect => ({
  type: 'delay',
  time: Math.max(LIMITS.delayTime.min, two(t.between(0.05, 0.2))),
  feedback: two(t.between(0.2, 0.5)),
  mix: two(t.between(0.2, 0.4)),
});
const reverb = (t: Tools): Effect => ({ type: 'reverb', decay: two(t.between(0.3, 1.5)), mix: two(t.between(0.15, 0.35)) });

const BUILDERS: Record<RandomKind, (t: Tools) => Sound> = { blip, laser, jump, hit, wobble };

/** About 30% of the time, a second, slightly detuned copy of the first oscillator, with the same pitch modulation. */
function thicken(sound: Sound, t: Tools): Sound {
  const first = sound.oscillators[0]!;
  if (sound.oscillators.length !== 1 || first.gain === 0 || !t.chance(0.3)) return sound;
  const cents = Math.round(t.between(5, 25)) * (t.chance(0.5) ? 1 : -1);
  const copies = sound.modulation
    .filter((m) => m.target === 'oscillators.0.frequency')
    .map((m) => ({ ...m, target: 'oscillators.1.frequency' }));
  return { ...sound, oscillators: [first, { ...first, detune: cents }], modulation: [...sound.modulation, ...copies] };
}

/** Shares out a total volume from 0.5 to 0.8, keeping each part's proportion. */
function level(sound: Sound, t: Tools): Sound {
  const parts = [...sound.oscillators.map((o) => o.gain), sound.noise.gain];
  const sum = parts.reduce((a, b) => a + b, 0);
  const scale = sum > 0 ? t.between(0.5, RANDOM_GAIN_SUM) / sum : 0;
  return {
    ...sound,
    oscillators: sound.oscillators.map((o) => ({ ...o, gain: floorTwo(o.gain * scale) })),
    noise: { ...sound.noise, gain: floorTwo(sound.noise.gain * scale) },
  };
}

/** Picks the kind and its settings for a seed. */
export function randomise(patch: Patch, seed: number): { patch: Patch; kind: RandomKind } {
  const next = mulberry32(seed);
  const between = (min: number, max: number) => min + (max - min) * next();
  const nyquist = patch.export.sampleRate / 2;
  const { duration } = patch;
  const t: Tools = {
    between,
    logBetween: (min, max) => {
      const top = Math.min(max, nyquist * NYQUIST_SHARE);
      return min * (top / min) ** next();
    },
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)]!,
    times: (a, d, r) => {
      // Shares are scaled down if they add up to more than the whole sound.
      const scale = Math.min(1, 1 / Math.max(a + d + r, 1e-9));
      return { attack: floorMs(a * scale * duration), decay: floorMs(d * scale * duration), release: floorMs(r * scale * duration) };
    },
    maxDepth: (base) => Math.min(LIMITS.envDepth.max, (nyquist * NYQUIST_SHARE) / base - 1),
    duration,
    nyquist,
  };
  const kind = t.pick(RANDOM_KINDS);
  const sound = level(thicken(BUILDERS[kind](t), t), t);
  const kept: Patch = { ...patch };
  delete kept.filter;
  return {
    kind,
    patch: {
      ...kept,
      seed: seed >>> 0,
      oscillators: sound.oscillators,
      noise: sound.noise,
      ...(sound.filter ? { filter: { ...sound.filter, q: Math.min(sound.filter.q, MAX_Q) } } : {}),
      modulation: sound.modulation,
      effects: sound.effects,
    },
  };
}

/**
 * A new random sound with the same name, length and export settings
 * (spec section 5.4). Pure: the caller supplies the seed.
 */
export function randomisePatch(patch: Patch, seed: number): Patch {
  return randomise(patch, seed).patch;
}
