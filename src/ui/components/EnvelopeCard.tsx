import { LIMITS } from '../../core/limits';
import { isAmplitude, targetLabel } from '../../core/targets';
import type { Envelope } from '../../core/types';
import { checkEnvDepth, checkEnvTime, checkSustain } from '../../core/validate';
import { roundEnvDepth, roundGain, roundTime } from '../numbers';
import { modulatorField, type FieldName } from '../store';
import { NumberField } from './NumberField';
import { SelectField } from './SelectField';

const { envTime: TIME, sustain: SUSTAIN, envDepth: DEPTH } = LIMITS;

type Times = 'attack' | 'decay' | 'release';

const TIME_HELP: Record<Times, string> = {
  attack: 'How long it takes to rise at the start.',
  decay: 'How long it then takes to fall to the sustain level.',
  release: 'How long it takes to fall away at the end of the sound.',
};

interface Props {
  id: number;
  number: number;
  envelope: Envelope;
  targets: string[];
  /** Targets that another envelope already has. */
  taken: ReadonlySet<string>;
  errors: Record<FieldName, string>;
  onTarget: (target: string) => void;
  onChange: (change: Partial<Omit<Envelope, 'source' | 'target'>>) => void;
  onError: (field: FieldName, message: string | null) => void;
  onRemove: () => void;
}

/** An envelope: it shapes a setting over the length of the sound. */
export function EnvelopeCard(props: Props) {
  const { id, number, envelope, targets, taken, errors, onTarget, onChange, onError, onRemove } = props;
  const timingId = modulatorField(id, 'timing');
  const timing = errors[timingId];
  const field = (name: Times | 'sustain' | 'depth') => {
    const fieldId = modulatorField(id, name);
    return {
      id: fieldId,
      value: envelope[name],
      error: errors[fieldId],
      onChange: (value: number) => onChange({ [name]: value }),
      onError: (message: string | null) => onError(fieldId, message),
    };
  };
  const time = (name: Times, label: string) => (
    <NumberField
      {...field(name)}
      label={label}
      unit="s"
      unitSpoken="seconds"
      help={TIME_HELP[name]}
      format={String}
      check={(v) => checkEnvTime(v, name)}
      round={(v) => v}
      slider={{ min: TIME.min, max: TIME.max, step: 0.01, to: (v) => v, from: roundTime }}
      sharedError={{ id: timingId, active: timing !== undefined }}
    />
  );
  const labels = Object.fromEntries(targets.map((t) => [t, targetLabel(t)]));
  const volume = isAmplitude(envelope.target);
  const what = envelope.target === 'filter.frequency' ? 'cutoff' : 'pitch';

  return (
    <fieldset class="card">
      <legend>
        <h3>Modulator {number}: Envelope</h3>
      </legend>
      <SelectField
        id={modulatorField(id, 'target')}
        label="Target"
        help="The setting this envelope shapes. Each setting can have one envelope."
        value={envelope.target}
        options={targets}
        optionLabels={labels}
        disabled={{ options: taken, note: '(has an envelope)' }}
        onChange={onTarget}
      />
      {time('attack', 'Attack')}
      {time('decay', 'Decay')}
      <NumberField
        {...field('sustain')}
        label="Sustain"
        help="The level it holds after the decay, from 0 (none) to 1 (full)."
        format={String}
        check={(v) => checkSustain(v)}
        round={(v) => v}
        slider={{ min: SUSTAIN.min, max: SUSTAIN.max, step: 0.01, to: (v) => v, from: roundGain }}
      />
      {time('release', 'Release')}
      {!volume && (
        <NumberField
          {...field('depth')}
          label="Depth"
          help={`How far the ${what} rises at the peak. At 1 it doubles, and at 6 it goes up to 7 times. The browser limits very high results.`}
          format={String}
          check={(v) => checkEnvDepth(v)}
          round={(v) => v}
          slider={{ min: DEPTH.min, max: DEPTH.max, step: 0.1, to: (v) => v, from: roundEnvDepth }}
        />
      )}
      {/* Always on the page, so the times can point at it. */}
      <p id={timingId} class="field-error">
        {timing !== undefined && (
          <>
            <span aria-hidden="true">⚠ </span>
            {timing}
          </>
        )}
      </p>
      <button type="button" aria-label={`Remove modulator ${number}`} onClick={onRemove}>
        Remove
      </button>
    </fieldset>
  );
}
