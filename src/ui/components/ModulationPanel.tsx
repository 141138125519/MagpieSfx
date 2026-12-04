import { MAX_MODULATORS } from '../../core/limits';
import { targetsFor } from '../../core/targets';
import type { Lfo, Patch } from '../../core/types';
import type { FieldName } from '../store';
import { LfoCard } from './LfoCard';

interface Props {
  patch: Patch;
  modulatorIds: number[];
  errors: Record<FieldName, string>;
  onAddLfo: () => void;
  onChangeLfo: (id: number, change: Partial<Omit<Lfo, 'source'>>) => void;
  onError: (field: FieldName, message: string | null) => void;
  onRemove: (id: number) => void;
}

export function ModulationPanel({ patch, modulatorIds, errors, onAddLfo, onChangeLfo, onError, onRemove }: Props) {
  const targets = targetsFor(patch);
  const full = patch.modulation.length >= MAX_MODULATORS;
  return (
    <section class="panel" aria-labelledby="modulation-heading">
      <h2 id="modulation-heading">Modulation</h2>
      <p id="modulation-help" class="help">
        Modulators change a setting while the sound plays.
      </p>
      {patch.modulation.map((modulator, index) => {
        const id = modulatorIds[index]!;
        // Envelopes are refused when a patch is loaded until they are built.
        if (modulator.source !== 'lfo') return null;
        return (
          <LfoCard
            key={id}
            id={id}
            number={index + 1}
            lfo={modulator}
            targets={targets}
            errors={errors}
            onChange={(change) => onChangeLfo(id, change)}
            onError={onError}
            onRemove={() => onRemove(id)}
          />
        );
      })}
      <button
        id="add-lfo"
        type="button"
        aria-disabled={full ? 'true' : undefined}
        aria-describedby="add-modulator-help"
        onClick={onAddLfo}
      >
        Add LFO
      </button>
      <p id="add-modulator-help" class="help">
        An LFO makes a setting wobble, for vibrato or tremolo. Use up to {MAX_MODULATORS} modulators in one sound.
        {full && ' Remove one to add another.'}
      </p>
    </section>
  );
}
