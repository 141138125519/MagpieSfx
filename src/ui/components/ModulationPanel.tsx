import { MAX_MODULATORS } from '../../core/limits';
import { envelopeTargets, targetsFor } from '../../core/targets';
import type { Envelope, Lfo, Patch } from '../../core/types';
import type { FieldName } from '../store';
import { EnvelopeCard } from './EnvelopeCard';
import { LfoCard } from './LfoCard';
import { Panel } from './Panel';
import { ButtonTip } from './HelpIcon';

interface Props {
  patch: Patch;
  modulatorIds: number[];
  errors: Record<FieldName, string>;
  onAddLfo: () => void;
  onAddEnvelope: () => void;
  onTarget: (id: number, target: string) => void;
  onChangeLfo: (id: number, change: Partial<Omit<Lfo, 'source'>>) => void;
  onChangeEnvelope: (id: number, change: Partial<Omit<Envelope, 'source' | 'target'>>) => void;
  onError: (field: FieldName, message: string | null) => void;
  onRemove: (id: number) => void;
}

export function ModulationPanel(props: Props) {
  const { patch, modulatorIds, errors, onAddLfo, onAddEnvelope, onTarget, onChangeLfo, onChangeEnvelope, onError, onRemove } =
    props;
  const targets = targetsFor(patch);
  const full = patch.modulation.length >= MAX_MODULATORS;
  const noTarget = targets.every((t) => envelopeTargets(patch.modulation).has(t));
  return (
    <Panel id="modulation" title="Modulation" help="Modulators change a setting while the sound plays.">
      {patch.modulation.map((modulator, index) => {
        const id = modulatorIds[index]!;
        const common = {
          key: id,
          id,
          number: index + 1,
          targets,
          errors,
          onError,
          onRemove: () => onRemove(id),
        };
        return modulator.source === 'lfo' ? (
          <LfoCard {...common} lfo={modulator} onChange={(change) => onChangeLfo(id, change)} />
        ) : (
          <EnvelopeCard
            {...common}
            envelope={modulator}
            taken={envelopeTargets(patch.modulation, index)}
            onTarget={(target) => onTarget(id, target)}
            onChange={(change) => onChangeEnvelope(id, change)}
          />
        );
      })}
      <ButtonTip
        id="add-modulator-help"
        help={
          <>
            An LFO makes a setting wobble, for vibrato or tremolo. An envelope shapes it over the sound, for a fade or a
            falling pitch. Use up to {MAX_MODULATORS} modulators in one sound.
            {full && ' Remove one to add another.'}
            {!full && noTarget && ' Every setting already has an envelope.'}
          </>
        }
      >
        <div class="button-row">
          <button
            id="add-lfo"
            type="button"
            aria-disabled={full ? 'true' : undefined}
            aria-describedby="add-modulator-help"
            onClick={onAddLfo}
          >
            Add LFO
          </button>
          <button
            id="add-envelope"
            type="button"
            aria-disabled={full || noTarget ? 'true' : undefined}
            aria-describedby="add-modulator-help"
            onClick={onAddEnvelope}
          >
            Add envelope
          </button>
        </div>
      </ButtonTip>
    </Panel>
  );
}
