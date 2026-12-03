import { LIMITS } from '../../core/limits';
import { checkGain } from '../../core/validate';
import { roundGain } from '../numbers';
import { NumberField } from './NumberField';

interface Props {
  id: string;
  help: string;
  value: number;
  error: string | undefined;
  onChange: (value: number) => void;
  onError: (message: string | null) => void;
}

/** The volume of one sound source. */
export function GainField(props: Props) {
  const { min, max } = LIMITS.gain;
  return (
    <NumberField
      {...props}
      label="Volume"
      format={String}
      check={(v) => checkGain(v)}
      round={(v) => v}
      slider={{ min, max, step: 0.01, to: (v) => v, from: roundGain }}
    />
  );
}
