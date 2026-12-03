import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/prng';
import { NOISE_TYPES } from '../src/core/types';
import { peakOf } from '../src/engine/frames';
import { generateNoise } from '../src/engine/noise';

it('mulberry32 is repeatable and stays from 0 to 1', () => {
  const take = (seed: number) => Array.from({ length: 1000 }, mulberry32(seed));
  expect(take(7)).toEqual(take(7));
  expect(take(7)).not.toEqual(take(8));
  for (const seed of [0, 1, 4294967295]) expect(take(seed).every((x) => x >= 0 && x < 1)).toBe(true);
});

describe.each(NOISE_TYPES)('%s noise', (type) => {
  it.each([8000, 44100, 96000])('is clean, full scale and centred at %d Hz', (rate) => {
    const samples = generateNoise(type, rate, rate, 1);
    expect(samples).toHaveLength(rate);
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(peakOf(samples)).toBeCloseTo(1, 6);
    const mean = samples.reduce((a, b) => a + b, 0) / rate;
    expect(Math.abs(mean)).toBeLessThan(0.05);
  });

  it('depends only on its settings', () => {
    expect(generateNoise(type, 500, 44100, 1)).toEqual(generateNoise(type, 500, 44100, 1));
    expect(generateNoise(type, 500, 44100, 1)).not.toEqual(generateNoise(type, 500, 44100, 2));
  });

  it('works for the shortest sound', () => {
    expect(peakOf(generateNoise(type, 80, 8000, 1))).toBeCloseTo(1, 6);
  });
});

it('is deeper from white to pink to brown', () => {
  // Deep sounds change little from one sample to the next.
  const roughness = (type: (typeof NOISE_TYPES)[number]) => {
    const s = generateNoise(type, 44100, 44100, 1);
    let change = 0;
    let energy = 0;
    for (let i = 1; i < s.length; i++) {
      change += (s[i]! - s[i - 1]!) ** 2;
      energy += s[i]! ** 2;
    }
    return change / energy;
  };
  expect(roughness('pink')).toBeLessThan(roughness('white') / 2);
  expect(roughness('brown')).toBeLessThan(roughness('pink') / 2);
});
