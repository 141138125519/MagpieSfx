import { LIMITS, type Limit } from '../../core/limits';
import type { Effect } from '../../core/types';
import { checkEffectField, EFFECT_FIELDS } from '../../core/validate';
import { roundDuration, roundGain } from '../numbers';
import { effectField, effectFields, type FieldName } from '../store';
import { NumberField } from './NumberField';

export const EFFECT_LABELS: Record<Effect['type'], string> = {
  distortion: 'Distortion',
  delay: 'Delay',
  reverb: 'Reverb',
};

const TAIL = 'Anything past the end of the sound is cut off, so lengthen the sound to hear more.';

/** How each number field looks. Every slider step changes the value. */
const FIELDS: Record<string, { label: string; help: string; seconds?: boolean }> = {
  amount: { label: 'Amount', help: 'How hard the sound is driven. Higher is harsher and louder.' },
  mix: { label: 'Mix', help: 'How much of the effect you hear. 0 is none, 1 is only the effect.' },
  time: { label: 'Time', help: `The gap between echoes. ${TAIL}`, seconds: true },
  feedback: { label: 'Feedback', help: 'How much of each echo comes back again. Higher gives more echoes.' },
  decay: { label: 'Decay', help: `How long the reverb takes to die away. ${TAIL}`, seconds: true },
};

interface Props {
  id: number;
  number: number;
  count: number;
  effect: Effect;
  errors: Record<FieldName, string>;
  onChange: (change: Record<string, number>) => void;
  onError: (field: FieldName, message: string | null) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}

export function EffectCard({ id, number, count, effect, errors, onChange, onError, onMove, onRemove }: Props) {
  const limits = EFFECT_FIELDS[effect.type] as Record<string, keyof typeof LIMITS>;
  return (
    <fieldset class="card">
      <legend>
        <h3>
          Effect {number}: {EFFECT_LABELS[effect.type]}
        </h3>
      </legend>
      {effectFields(effect.type).map((name) => {
        const fieldId = effectField(id, name);
        const { label, help, seconds } = FIELDS[name]!;
        const { min, max }: Limit = LIMITS[limits[name]!];
        return (
          <NumberField
            key={fieldId}
            id={fieldId}
            label={label}
            {...(seconds && { unit: 's', unitSpoken: 'seconds' })}
            help={help}
            value={(effect as unknown as Record<string, number>)[name]!}
            error={errors[fieldId]}
            format={String}
            check={(v) => checkEffectField(effect.type, name as never, v)}
            round={(v) => v}
            slider={{ min, max, step: 0.01, to: (v) => v, from: seconds ? roundDuration : roundGain }}
            onChange={(value) => onChange({ [name]: value })}
            onError={(message) => onError(fieldId, message)}
          />
        );
      })}
      <div class="button-row">
        <button
          id={effectField(id, 'up')}
          type="button"
          aria-label={`Move effect ${number} up`}
          aria-disabled={number === 1 ? 'true' : undefined}
          onClick={() => onMove(-1)}
        >
          Move up
        </button>
        <button
          id={effectField(id, 'down')}
          type="button"
          aria-label={`Move effect ${number} down`}
          aria-disabled={number === count ? 'true' : undefined}
          onClick={() => onMove(1)}
        >
          Move down
        </button>
        <button type="button" aria-label={`Remove effect ${number}`} onClick={onRemove}>
          Remove
        </button>
      </div>
    </fieldset>
  );
}
