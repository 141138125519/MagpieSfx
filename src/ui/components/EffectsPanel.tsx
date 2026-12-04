import { useState } from 'preact/hooks';
import { MAX_EFFECTS } from '../../core/limits';
import type { EffectType, Patch } from '../../core/types';
import type { FieldName } from '../store';
import { EFFECT_LABELS, EffectCard } from './EffectCard';
import { SelectField } from './SelectField';

/** The effects this build can add. Delay and reverb follow in FR-07 part 2. */
const AVAILABLE: readonly EffectType[] = ['distortion'];

const TYPE_HELP: Record<EffectType, string> = {
  distortion: 'Distortion makes the sound rough and buzzy.',
  delay: 'Delay repeats the sound as echoes.',
  reverb: 'Reverb makes the sound ring as if in a room or hall.',
};

interface Props {
  patch: Patch;
  effectIds: number[];
  errors: Record<FieldName, string>;
  onAdd: (type: EffectType) => void;
  onChange: (id: number, change: Record<string, number>) => void;
  onError: (field: FieldName, message: string | null) => void;
  onMove: (id: number, by: -1 | 1) => void;
  onRemove: (id: number) => void;
}

export function EffectsPanel({ patch, effectIds, errors, onAdd, onChange, onError, onMove, onRemove }: Props) {
  const [type, setType] = useState<EffectType>(AVAILABLE[0]!);
  const full = patch.effects.length >= MAX_EFFECTS;
  return (
    <section class="panel" aria-labelledby="effects-heading">
      <h2 id="effects-heading">Effects</h2>
      <p class="help">Effects change the whole sound, in order from the first to the last.</p>
      {patch.effects.map((effect, index) => {
        const id = effectIds[index]!;
        return (
          <EffectCard
            key={id}
            id={id}
            number={index + 1}
            count={patch.effects.length}
            effect={effect}
            errors={errors}
            onChange={(change) => onChange(id, change)}
            onError={onError}
            onMove={(by) => onMove(id, by)}
            onRemove={() => onRemove(id)}
          />
        );
      })}
      <SelectField
        id="effect-type"
        label="Effect type"
        help={TYPE_HELP[type]}
        value={type}
        options={AVAILABLE}
        optionLabels={EFFECT_LABELS}
        onChange={setType}
      />
      <button
        id="add-effect"
        type="button"
        aria-disabled={full ? 'true' : undefined}
        aria-describedby="add-effect-help"
        onClick={() => onAdd(type)}
      >
        Add effect
      </button>
      <p id="add-effect-help" class="help">
        Use up to {MAX_EFFECTS} effects in one sound.{full && ' Remove one to add another.'}
      </p>
    </section>
  );
}
