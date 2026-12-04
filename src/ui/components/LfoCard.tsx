import { LIMITS } from '../../core/limits';
import { isAmplitude, targetLabel } from '../../core/targets';
import { WAVEFORMS, type Lfo } from '../../core/types';
import { checkLfoDepth, checkLfoRate } from '../../core/validate';
import { fromLog, roundGain, roundRate, toLog } from '../numbers';
import { modulatorField, type FieldName } from '../store';
import { NumberField } from './NumberField';
import { WAVEFORM_LABELS } from './OscillatorCard';
import { SelectField } from './SelectField';

const { lfoRate: RATE, lfoDepth: DEPTH } = LIMITS;

interface Props {
  id: number;
  number: number;
  lfo: Lfo;
  /** Every target the sound has now. */
  targets: string[];
  errors: Record<FieldName, string>;
  onChange: (change: Partial<Omit<Lfo, 'source'>>) => void;
  onError: (field: FieldName, message: string | null) => void;
  onRemove: () => void;
}

function depthHelp(target: string): string {
  if (isAmplitude(target)) return 'How far the volume rises and falls. At 1 it swings from silent to twice as loud.';
  const what = target === 'filter.frequency' ? 'cutoff' : 'pitch';
  return `How far the ${what} moves either way, as a share of its setting. 0.1 is 10%. The browser limits very high results.`;
}

/** A low-frequency oscillator: it makes a setting wobble while the sound plays. */
export function LfoCard({ id, number, lfo, targets, errors, onChange, onError, onRemove }: Props) {
  const field = (name: 'rate' | 'depth') => {
    const fieldId = modulatorField(id, name);
    return {
      id: fieldId,
      value: lfo[name],
      error: errors[fieldId],
      onChange: (value: number) => onChange({ [name]: value }),
      onError: (message: string | null) => onError(fieldId, message),
    };
  };
  const labels = Object.fromEntries(targets.map((t) => [t, targetLabel(t)]));

  return (
    <fieldset class="card">
      <legend>
        <h3>Modulator {number}: LFO</h3>
      </legend>
      <SelectField
        id={modulatorField(id, 'target')}
        label="Target"
        help="The setting this LFO makes wobble."
        value={lfo.target}
        options={targets}
        optionLabels={labels}
        onChange={(target) => onChange({ target })}
      />
      <SelectField
        id={modulatorField(id, 'waveform')}
        label="Waveform"
        help="The shape of the wobble, from smooth (sine) to jumping between two values (square)."
        value={lfo.waveform}
        options={WAVEFORMS}
        optionLabels={WAVEFORM_LABELS}
        onChange={(waveform) => onChange({ waveform })}
      />
      <NumberField
        {...field('rate')}
        label="Rate"
        unit="Hz"
        unitSpoken="hertz"
        help="How many times a second the setting wobbles."
        format={String}
        check={(v) => checkLfoRate(v)}
        round={(v) => v}
        slider={{
          min: 0,
          max: 1,
          step: 0.005,
          to: (v) => toLog(v, RATE.min, RATE.max),
          from: (p) => roundRate(fromLog(p, RATE.min, RATE.max)),
        }}
      />
      <NumberField
        {...field('depth')}
        label="Depth"
        help={depthHelp(lfo.target)}
        format={String}
        check={(v) => checkLfoDepth(v)}
        round={(v) => v}
        slider={{ min: DEPTH.min, max: DEPTH.max, step: 0.01, to: (v) => v, from: roundGain }}
      />
      <button type="button" aria-label={`Remove modulator ${number}`} onClick={onRemove}>
        Remove
      </button>
    </fieldset>
  );
}
