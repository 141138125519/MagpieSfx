import { useState } from 'preact/hooks';
import { MAX_EFFECTS } from '../../core/limits';
import { EFFECT_TYPES, type EffectType, type Patch } from '../../core/types';
import type { FieldName } from '../store';
import { EFFECT_LABELS, EffectCard } from './EffectCard';
import { SelectField } from './SelectField';
import { Panel } from './Panel';
import { ButtonTip } from './HelpIcon';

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
  const [type, setType] = useState<EffectType>('distortion');
  const full = patch.effects.length >= MAX_EFFECTS;
  return (
    <Panel id="effects" title="Effects" help="Effects change the whole sound, in order from the first to the last.">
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
        options={EFFECT_TYPES}
        optionLabels={EFFECT_LABELS}
        onChange={setType}
      />
      <ButtonTip id="add-effect-help" help={<>Use up to {MAX_EFFECTS} effects in one sound.{full && ' Remove one to add another.'}</>}>
        <button
          id="add-effect"
          type="button"
          aria-disabled={full ? 'true' : undefined}
          aria-describedby="add-effect-help"
          onClick={() => onAdd(type)}
        >
          Add effect
        </button>
      </ButtonTip>
    </Panel>
  );
}
