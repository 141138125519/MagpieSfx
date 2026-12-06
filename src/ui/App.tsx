import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { LIMITS, MAX_OSCILLATORS } from '../core/limits';
import { BIT_DEPTHS, SAMPLE_RATES, type BitDepth, type SampleRate } from '../core/types';
import { checkDuration } from '../core/validate';
import { MessageArea } from './components/MessageArea';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { EffectsPanel } from './components/EffectsPanel';
import { FilterPanel } from './components/FilterPanel';
import { LibraryPanel } from './components/LibraryPanel';
import { LOAD_PATCH_INPUT, PatchFileButtons } from './components/PatchFileButtons';
import { Panel } from './components/Panel';
import { ModulationPanel } from './components/ModulationPanel';
import { NoisePanel } from './components/NoisePanel';
import { NumberField } from './components/NumberField';
import { OscillatorCard } from './components/OscillatorCard';
import { SelectField } from './components/SelectField';
import { ProblemsDialog } from './components/ProblemsDialog';
import { Waveform } from './components/Waveform';
import { focusField } from './focus';
import { roundDuration } from './numbers';
import { effectField, effectFields, fixCount, modulatorField, oscillatorField, pageErrors, type Store } from './store';
import { ButtonTip, HelpIcon } from './components/HelpIcon';

const { duration: DUR } = LIMITS;

/** Shown below 1024 px wide (BR-06, spec section 8). */
export const NARROW_NOTICE = 'MagpieSfx is designed for desktop screens. It works at this width, but some panels are cramped.';

/** The lists' labels, with short hints (D-47). */
const SAMPLE_RATE_LABELS: Record<`${SampleRate}`, string> = {
  '8000': '8000 Hz (telephone)',
  '11025': '11025 Hz (early games)',
  '22050': '22050 Hz (retro)',
  '44100': '44100 Hz (CD quality, default)',
  '48000': '48000 Hz (video)',
  '96000': '96000 Hz (studio)',
};

const BIT_DEPTH_LABELS: Record<`${BitDepth}`, string> = {
  '8': '8-bit (retro, noisy)',
  '16': '16-bit (CD quality, default)',
  '24': '24-bit (studio)',
  '32': '32-bit (largest files)',
};

export function App({ store }: { store: Store }) {
  const [state, setState] = useState(store.get);
  useEffect(() => {
    const unsubscribe = store.subscribe(() => setState(store.get()));
    // Catches anything that changed before this ran, such as a quick first render.
    setState(store.get());
    return unsubscribe;
  }, [store]);

  const { patch, oscillatorIds, modulatorIds, effectIds, revision, fieldErrors, busy, playing } = state;
  const { sampleRate, bitDepth } = patch.export;
  // Includes envelope timing errors, which come from the patch.
  const errors = pageErrors(state);
  const blocked = Object.keys(errors).length > 0;

  async function onExport() {
    const invalid = await store.exportWav();
    if (invalid) focusField(invalid);
  }

  function onTogglePlay() {
    const invalid = store.togglePlay();
    if (invalid) focusField(invalid);
  }

  useEffect(() => {
    // Runs after a field's own Enter handling, so a typed value is used straight away.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault(); // Otherwise a focused button would be pressed as well.
      if (!event.repeat) onTogglePlay();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [store]);

  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);

  /**
   * Help texts show as tooltips from their "i" icon or on focus (D-59, D-60). Escape
   * hides the open one, as WCAG 1.4.13 asks, until the pointer or focus leaves its field.
   */
  function hideTipOnEscape(event: KeyboardEvent) {
    if (event.key === 'Escape') (event.target as HTMLElement).closest('.field, .tip-host')?.classList.add('tip-dismissed');
  }

  function showTipAgain(event: FocusEvent | MouseEvent) {
    const field = (event.target as HTMLElement).closest('.field, .tip-host');
    const next = event.relatedTarget as Node | null;
    if (field && !(next && field.contains(next))) field.classList.remove('tip-dismissed');
  }

  /** Opening goes to the panel; closing leaves focus on the button (D-53). */
  function toggleDiagnostics() {
    const panel = document.getElementById('diagnostics') as HTMLDetailsElement | null;
    if (!panel) return;
    const open = !panel.open;
    panel.open = open;
    setDiagnosticsOpen(open);
    if (!open) return;
    panel.scrollIntoView({ block: 'start' });
    panel.querySelector('summary')?.focus({ preventScroll: true });
  }

  // Focus has to wait until the new card is on the page, or the old one has gone.
  const pendingFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    focusField(pendingFocus.current);
    pendingFocus.current = null;
  }, [oscillatorIds, modulatorIds, effectIds, state.history]);

  function focusWaveform(id: number | null) {
    if (id !== null) pendingFocus.current = oscillatorField(id, 'waveform');
  }

  /** With no modulators left, focus goes to the Add button. */
  function focusModulator(id: number | null) {
    pendingFocus.current = id !== null ? modulatorField(id, 'target') : 'add-lfo';
  }

  return (
    <div class="page tips" onKeyDown={hideTipOnEscape} onFocusOut={showTipAgain} onMouseOut={showTipAgain}>
      <header class="app-header">
        <h1>MagpieSfx</h1>
        <div class="header-actions">
          <PatchFileButtons
            onSavePatch={() => {
              const invalid = store.savePatch();
              if (invalid) focusField(invalid);
            }}
            onLoadPatch={(file) => void store.loadPatchFile(file, () => document.getElementById(LOAD_PATCH_INPUT)?.click())}
          />
          <button
            id="diagnostics-toggle"
            type="button"
            aria-expanded={diagnosticsOpen ? 'true' : 'false'}
            aria-controls="diagnostics"
            onClick={toggleDiagnostics}
          >
            Diagnostics
          </button>
        </div>
        <p class="narrow-notice">{NARROW_NOTICE}</p>
      </header>

      <main class="layout">
        <MessageArea
          banners={state.banners}
          announcement={state.announcement}
          fixCount={fixCount(state)}
          onDismiss={store.dismiss}
        />

        <LibraryPanel
          history={state.history}
          onLoadDefault={store.loadDefault}
          onLoadHistory={(id) => {
            if (store.loadHistory(id)) return;
            // The entry failed its check and was removed, so its button has gone.
            const newest = store.get().history[0];
            pendingFocus.current = newest ? `history-${newest.id}` : 'preset-default';
          }}
        />

        <section class="panel preview" aria-labelledby="preview-heading">
          <h2 id="preview-heading">Preview</h2>
          <Waveform display={state.display} stale={blocked} />
          <div class="button-row">
            <ButtonTip id="play-help" help="Or press Ctrl+Enter (Cmd+Enter on a Mac) anywhere on the page.">
              <button
                id="play"
                type="button"
                class="primary"
                aria-disabled={blocked && !playing ? 'true' : undefined}
                aria-describedby="play-help"
                aria-keyshortcuts="Control+Enter Meta+Enter"
                onClick={onTogglePlay}
              >
                {playing ? 'Stop' : 'Play'}
              </button>
            </ButtonTip>
            <ButtonTip id="randomise-help" help="Makes a new random sound effect.">
              <button id="randomise" type="button" class="secondary" aria-describedby="randomise-help" onClick={() => store.randomise()}>
                Randomise
              </button>
            </ButtonTip>
          </div>
          <div class="field">
            <label class="check">
              <input
                id="auto-play"
                type="checkbox"
                aria-describedby="auto-play-help"
                checked={state.autoPlay}
                onChange={(e) => store.setAutoPlay(e.currentTarget.checked)}
              />
              Auto-play
            </label>
            <HelpIcon />
            <p id="auto-play-help" class="help">
              Plays the sound each time you change a setting.
            </p>
          </div>
        </section>

        <section class="panel export" aria-labelledby="export-heading">
          <h2 id="export-heading">Export</h2>
          <NumberField
            key={`duration-${revision}`}
            id="duration"
            label="Duration"
            unit="s"
            unitSpoken="seconds"
            help="How long the sound lasts."
            value={patch.duration}
            error={fieldErrors.duration}
            format={(v) => v.toFixed(2)}
            check={(v) => checkDuration(v)}
            round={roundDuration}
            slider={{ min: DUR.min, max: DUR.max, step: 0.01, to: (v) => v, from: (p) => p }}
            onChange={store.setDuration}
            onError={(message) => store.setFieldError('duration', message)}
          />
          <SelectField
            id="sample-rate"
            label="Sample rate"
            help="Samples per second. Lower rates sound duller and more retro, and make smaller files. Every frequency must stay below half this rate."
            value={`${sampleRate}`}
            options={SAMPLE_RATES.map((r) => `${r}` as const)}
            optionLabels={SAMPLE_RATE_LABELS}
            onChange={(value) => store.setExport({ sampleRate: Number(value) as SampleRate })}
          />
          <SelectField
            id="bit-depth"
            label="Bit depth"
            help="How finely each sample is stored. Lower depths add hiss and sound more retro."
            value={`${bitDepth}`}
            options={BIT_DEPTHS.map((d) => `${d}` as const)}
            optionLabels={BIT_DEPTH_LABELS}
            onChange={(value) => store.setExport({ bitDepth: Number(value) as BitDepth })}
          />
          <p>Format: WAV, mono</p>
          <div class="field">
            <label for="file-name">File name</label>
            <HelpIcon />
            <input
              id="file-name"
              type="text"
              autocomplete="off"
              aria-describedby="file-name-help"
              value={state.fileName}
              onInput={(e) => store.setFileName(e.currentTarget.value)}
              onBlur={store.commitFileName}
            />
            <p id="file-name-help" class="help">
              The name of this sound and its saved files. “.wav” is added if it’s missing.
            </p>
          </div>
          <button
            type="button"
            id="export"
            class="primary"
            aria-disabled={blocked || busy ? 'true' : undefined}
            aria-busy={busy ? 'true' : undefined}
            onClick={() => void onExport()}
          >
            Export WAV
          </button>
        </section>

        <section class="sound-design" aria-label="Sound design">
          <div class="sound-column">
            <Panel id="oscillators" title="Oscillators">
              {patch.oscillators.map((oscillator, index) => {
                const id = oscillatorIds[index]!;
                return (
                  <OscillatorCard
                    key={id}
                    id={id}
                    number={index + 1}
                    oscillator={oscillator}
                    sampleRate={sampleRate}
                    errors={errors}
                    canRemove={patch.oscillators.length > 1}
                    onChange={(change) => store.setOscillator(id, change)}
                    onError={store.setFieldError}
                    onRemove={() => focusWaveform(store.removeOscillator(id))}
                  />
                );
              })}
              <ButtonTip
                id="add-oscillator-help"
                help={
                  <>
                    Mix up to {MAX_OSCILLATORS} oscillators in one sound.
                    {patch.oscillators.length >= MAX_OSCILLATORS && ' Remove one to add another.'}
                  </>
                }
              >
                <button
                  id="add-oscillator"
                  type="button"
                  aria-disabled={patch.oscillators.length >= MAX_OSCILLATORS ? 'true' : undefined}
                  aria-describedby="add-oscillator-help"
                  onClick={() => focusWaveform(store.addOscillator())}
                >
                  Add oscillator
                </button>
              </ButtonTip>
            </Panel>

            <NoisePanel
              key={`noise-${revision}`}
              noise={patch.noise}
              error={fieldErrors['noise-gain']}
              onChange={store.setNoise}
              onError={(message) => store.setFieldError('noise-gain', message)}
            />

            <FilterPanel
              key={`filter-${revision}`}
              filter={patch.filter}
              sampleRate={sampleRate}
              errors={errors}
              onEnabled={store.setFilterEnabled}
              onChange={store.setFilter}
              onError={store.setFieldError}
            />
          </div>
          <div class="sound-column">
            <ModulationPanel
              patch={patch}
              modulatorIds={modulatorIds}
              errors={errors}
              onAddLfo={() => {
                const id = store.addLfo();
                if (id !== null) focusModulator(id);
              }}
              onAddEnvelope={() => {
                const id = store.addEnvelope();
                if (id !== null) focusModulator(id);
              }}
              onTarget={store.setModulatorTarget}
              onChangeLfo={store.setLfo}
              onChangeEnvelope={store.setEnvelope}
              onError={store.setFieldError}
              onRemove={(id) => focusModulator(store.removeModulator(id))}
            />

            <EffectsPanel
              patch={patch}
              effectIds={effectIds}
              errors={errors}
              onAdd={(type) => {
                const id = store.addEffect(type);
                if (id !== null) pendingFocus.current = effectField(id, effectFields(type)[0]!);
              }}
              onChange={store.setEffect}
              onError={store.setFieldError}
              onMove={(id, by) => {
                // Moving a card in the page can drop focus, so it is put back on the button.
                const to = effectIds.indexOf(id) + by;
                if (to >= 0 && to < effectIds.length) pendingFocus.current = effectField(id, by < 0 ? 'up' : 'down');
                store.moveEffect(id, by);
              }}
              onRemove={(id) => {
                const next = store.removeEffect(id);
                const effect = next === null ? undefined : store.get().patch.effects[store.get().effectIds.indexOf(next)];
                pendingFocus.current = next !== null && effect ? effectField(next, effectFields(effect.type)[0]!) : 'effect-type';
              }}
            />
          </div>
        </section>

        <DiagnosticsPanel
          diagnostics={state.diagnostics}
          json={store.diagnosticsJson}
          announce={(text) => store.announce(text, false)}
          onToggle={setDiagnosticsOpen}
        />
      </main>

      {state.problems && (
        <ProblemsDialog
          problems={state.problems}
          onClose={() => {
            store.closeProblems();
            document.getElementById('load-patch')?.focus();
          }}
        />
      )}

      <footer>
        v{__APP_VERSION__} · MIT licence · <a href="https://github.com/141138125519/MagpieSfx">GitHub</a>
      </footer>
    </div>
  );
}
