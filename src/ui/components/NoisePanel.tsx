import { NOISE_TYPES, type NoiseType, type Patch } from '../../core/types';
import { GainField } from './GainField';
import { TabPanel } from './SoundDesign';
import { SelectField } from './SelectField';

const NOISE_LABELS: Record<NoiseType, string> = { white: 'White', pink: 'Pink', brown: 'Brown' };

interface Props {
  noise: Patch['noise'];
  error: string | undefined;
  onChange: (change: Partial<Patch['noise']>) => void;
  onError: (message: string | null) => void;
}

export function NoisePanel({ noise, error, onChange, onError }: Props) {
  return (
    <TabPanel id="noise">
      <fieldset class="plain">
        <legend class="visually-hidden">Noise</legend>
        <SelectField
          id="noise-type"
          label="Type"
          help="From a bright hiss (white) to a deep rumble (brown)."
          value={noise.type}
          options={NOISE_TYPES}
          optionLabels={NOISE_LABELS}
          onChange={(type) => onChange({ type })}
        />
        <GainField
          id="noise-gain"
          help="How loud the noise is. 0 is no noise."
          value={noise.gain}
          error={error}
          onChange={(gain) => onChange({ gain })}
          onError={onError}
        />
      </fieldset>
    </TabPanel>
  );
}
