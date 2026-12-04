import { LIMITS } from '../../core/limits';
import { WAVEFORMS, type Oscillator, type SampleRate, type Waveform } from '../../core/types';
import { checkDetune, checkFrequency } from '../../core/validate';
import { fromLog, roundFrequency, toLog } from '../numbers';
import { oscillatorField, type FieldName } from '../store';
import { GainField } from './GainField';
import { NumberField } from './NumberField';
import { SelectField } from './SelectField';

export const WAVEFORM_LABELS: Record<Waveform, string> = {
  sine: 'Sine',
  square: 'Square',
  sawtooth: 'Sawtooth',
  triangle: 'Triangle',
};

const { frequency: FREQ, detune: DETUNE } = LIMITS;

interface Props {
  id: number;
  number: number;
  oscillator: Oscillator;
  sampleRate: SampleRate;
  errors: Record<FieldName, string>;
  canRemove: boolean;
  onChange: (change: Partial<Oscillator>) => void;
  onError: (field: FieldName, message: string | null) => void;
  onRemove: () => void;
}

export function OscillatorCard(props: Props) {
  const { id, number, oscillator, sampleRate, errors, canRemove, onChange, onError, onRemove } = props;
  const field = (name: 'frequency' | 'detune' | 'gain') => {
    const fieldId = oscillatorField(id, name);
    return {
      id: fieldId,
      value: oscillator[name],
      error: errors[fieldId],
      onChange: (value: number) => onChange({ [name]: value }),
      onError: (message: string | null) => onError(fieldId, message),
    };
  };

  return (
    <fieldset class="card">
      <legend>
        <h3>Oscillator {number}</h3>
      </legend>
      <SelectField
        id={oscillatorField(id, 'waveform')}
        label="Waveform"
        help="The basic character of the sound, from smooth (sine) to buzzy (sawtooth)."
        value={oscillator.waveform}
        options={WAVEFORMS}
        optionLabels={WAVEFORM_LABELS}
        onChange={(waveform) => onChange({ waveform })}
      />
      <NumberField
        {...field('frequency')}
        label="Frequency"
        unit="Hz"
        unitSpoken="hertz"
        help="How high the note sounds."
        format={String}
        check={(v) => checkFrequency(v, sampleRate)}
        round={(v) => v}
        slider={{
          min: 0,
          max: 1,
          step: 0.001,
          to: (v) => toLog(v, FREQ.min, FREQ.max),
          from: (p) => roundFrequency(fromLog(p, FREQ.min, FREQ.max)),
        }}
      />
      <NumberField
        {...field('detune')}
        label="Detune"
        unit="cents"
        unitSpoken="cents"
        help="Shifts the pitch slightly. 100 cents is one piano key."
        format={String}
        check={(v) => checkDetune(v)}
        round={(v) => v}
        slider={{ min: DETUNE.min, max: DETUNE.max, step: 1, to: (v) => v, from: (p) => p }}
      />
      <GainField {...field('gain')} help="How loud this oscillator is. 0 is silent." />
      {canRemove && (
        <button type="button" aria-label={`Remove oscillator ${number}`} onClick={onRemove}>
          Remove
        </button>
      )}
    </fieldset>
  );
}
