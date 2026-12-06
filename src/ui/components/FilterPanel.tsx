import { LIMITS } from '../../core/limits';
import { FILTER_TYPES, type FilterType, type Patch, type SampleRate } from '../../core/types';
import { checkFrequency, checkQ } from '../../core/validate';
import { fromLog, roundFrequency, roundQ, toLog } from '../numbers';
import type { FieldName } from '../store';
import { NumberField } from './NumberField';
import { Panel } from './Panel';
import { SelectField } from './SelectField';
import { HelpIcon } from './HelpIcon';

type Filter = NonNullable<Patch['filter']>;

const FILTER_LABELS: Record<FilterType, string> = {
  lowpass: 'Low-pass',
  highpass: 'High-pass',
  bandpass: 'Band-pass',
  notch: 'Notch',
};

const FILTER_HELP: Record<FilterType, string> = {
  lowpass: 'Low-pass keeps sounds below the cutoff and softens those above it.',
  highpass: 'High-pass keeps sounds above the cutoff and thins out those below it.',
  bandpass: 'Band-pass keeps only sounds near the cutoff.',
  notch: 'Notch removes sounds near the cutoff.',
};

const { frequency: FREQ, q: Q } = LIMITS;

interface Props {
  filter: Filter | undefined;
  sampleRate: SampleRate;
  errors: Record<FieldName, string>;
  onEnabled: (on: boolean) => void;
  onChange: (change: Partial<Filter>) => void;
  onError: (field: FieldName, message: string | null) => void;
}

export function FilterPanel({ filter, sampleRate, errors, onEnabled, onChange, onError }: Props) {
  const field = (name: 'frequency' | 'q', value: number) => {
    const id = `filter-${name}`;
    return {
      id,
      value,
      error: errors[id],
      onChange: (next: number) => onChange({ [name]: next }),
      onError: (message: string | null) => onError(id, message),
    };
  };

  return (
    <Panel id="filter" title="Filter">
      <fieldset class="plain">
        <legend class="visually-hidden">Filter</legend>
        <div class="field">
          <label class="check">
            <input
              id="filter-on"
              type="checkbox"
              aria-describedby="filter-on-help"
              checked={filter !== undefined}
              onChange={(e) => onEnabled(e.currentTarget.checked)}
            />
            Use filter
          </label>
          <HelpIcon />
          <p id="filter-on-help" class="help">
            Shapes the tone by cutting some sounds and keeping others.
          </p>
        </div>
        {filter && (
          <>
            <SelectField
              id="filter-type"
              label="Type"
              help={FILTER_HELP[filter.type]}
              value={filter.type}
              options={FILTER_TYPES}
              optionLabels={FILTER_LABELS}
              onChange={(type) => onChange({ type })}
            />
            <NumberField
              {...field('frequency', filter.frequency)}
              label="Cutoff"
              unit="Hz"
              unitSpoken="hertz"
              help="Where the filter starts to work."
              format={String}
              check={(v) => checkFrequency(v, sampleRate, '$.filter.frequency', 'cutoff')}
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
              {...field('q', filter.q)}
              label="Resonance (Q)"
              help="How sharp the filter is. High values ring at the cutoff and can make the sound louder."
              format={String}
              check={(v) => checkQ(v)}
              round={(v) => v}
              slider={{
                min: 0,
                max: 1,
                step: 0.005,
                to: (v) => toLog(v, Q.min, Q.max),
                from: (p) => roundQ(fromLog(p, Q.min, Q.max)),
              }}
            />
          </>
        )}
      </fieldset>
    </Panel>
  );
}
