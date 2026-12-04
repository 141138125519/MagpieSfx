import type { Modulator, Patch } from './types';

/** What a modulator can control (spec section 4.3). */
export type Target =
  | { kind: 'master' }
  | { kind: 'oscillator'; index: number; param: 'frequency' | 'gain' }
  | { kind: 'noise' }
  | { kind: 'filter' };

export const TARGET_FORMS = 'master.gain, oscillators.N.frequency, oscillators.N.gain, noise.gain, filter.frequency';

/** Reads a target such as "oscillators.2.gain", or returns null if it is not one. */
export function parseTarget(text: string): Target | null {
  if (text === 'master.gain') return { kind: 'master' };
  if (text === 'noise.gain') return { kind: 'noise' };
  if (text === 'filter.frequency') return { kind: 'filter' };
  const match = /^oscillators\.(0|[1-9]\d*)\.(frequency|gain)$/.exec(text);
  if (!match) return null;
  return { kind: 'oscillator', index: Number(match[1]), param: match[2] as 'frequency' | 'gain' };
}

export function formatTarget(target: Target): string {
  switch (target.kind) {
    case 'master':
      return 'master.gain';
    case 'noise':
      return 'noise.gain';
    case 'filter':
      return 'filter.frequency';
    case 'oscillator':
      return `oscillators.${target.index}.${target.param}`;
  }
}

/** Volume targets are multiplied by their modulators. The rest are pitches and cutoffs (spec section 5.2). */
export function isAmplitude(target: string): boolean {
  const parsed = parseTarget(target);
  return parsed !== null && (parsed.kind !== 'oscillator' ? parsed.kind !== 'filter' : parsed.param === 'gain');
}

/** Every target the patch has now, in the order the page lists them. */
export function targetsFor(patch: Pick<Patch, 'oscillators' | 'filter'>): string[] {
  return [
    'master.gain',
    ...patch.oscillators.flatMap((_, i) => [`oscillators.${i}.frequency`, `oscillators.${i}.gain`]),
    'noise.gain',
    ...(patch.filter ? ['filter.frequency'] : []),
  ];
}

/** The plain name shown on the page, such as "Oscillator 1 pitch". */
export function targetLabel(target: string): string {
  const parsed = parseTarget(target);
  switch (parsed?.kind) {
    case 'master':
      return 'Master volume';
    case 'noise':
      return 'Noise volume';
    case 'filter':
      return 'Filter cutoff';
    case 'oscillator':
      return `Oscillator ${parsed.index + 1} ${parsed.param === 'frequency' ? 'pitch' : 'volume'}`;
    default:
      return target;
  }
}

/** Targets that already have an envelope, leaving out modulator `except` (one envelope per target). */
export function envelopeTargets(modulation: Modulator[], except = -1): Set<string> {
  return new Set(modulation.filter((m, i) => m.source === 'envelope' && i !== except).map((m) => m.target));
}

export interface Pruned {
  modulation: Modulator[];
  /** One entry per old modulator: whether it is still there. */
  kept: boolean[];
}

/**
 * D-14: removing oscillator `index` removes its modulators. Those aimed at
 * later oscillators are renumbered, so they keep following the same one.
 */
export function withoutOscillator(modulation: Modulator[], index: number): Pruned {
  const kept = modulation.map((m) => {
    const target = parseTarget(m.target);
    return !(target?.kind === 'oscillator' && target.index === index);
  });
  return {
    kept,
    modulation: modulation
      .filter((_, i) => kept[i])
      .map((m) => {
        const target = parseTarget(m.target);
        if (target?.kind !== 'oscillator' || target.index < index) return m;
        return { ...m, target: formatTarget({ ...target, index: target.index - 1 }) };
      }),
  };
}

/** D-14: turning the filter off removes the modulators aimed at its cutoff. */
export function withoutFilter(modulation: Modulator[]): Pruned {
  const kept = modulation.map((m) => m.target !== 'filter.frequency');
  return { kept, modulation: modulation.filter((_, i) => kept[i]) };
}
