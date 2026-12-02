import { useEffect, useState } from 'preact/hooks';
import { LIMITS } from '../core/limits';
import { WAVEFORMS, type Waveform } from '../core/types';
import { checkDuration, checkFrequency } from '../core/validate';
import { MessageArea } from './components/MessageArea';
import { NumberField } from './components/NumberField';
import { fromLog, roundDuration, roundFrequency, toLog } from './numbers';
import type { Store } from './store';

const WAVEFORM_LABELS: Record<Waveform, string> = {
  sine: 'Sine',
  square: 'Square',
  sawtooth: 'Sawtooth',
  triangle: 'Triangle',
};

const { frequency: FREQ, duration: DUR } = LIMITS;

export function App({ store }: { store: Store }) {
  const [state, setState] = useState(store.get);
  useEffect(() => store.subscribe(() => setState(store.get())), [store]);

  const { patch, revision, fieldErrors, busy } = state;
  const { sampleRate, bitDepth } = patch.export;
  const oscillator = patch.oscillators[0];
  const blocked = Object.keys(fieldErrors).length > 0;

  async function onExport() {
    const invalid = await store.exportWav();
    if (invalid) document.getElementById(invalid)?.focus();
  }

  if (!oscillator) return null; // The validator guarantees at least one oscillator.

  return (
    <div class="page">
      <header>
        <h1>MagpieSfx</h1>
      </header>

      <main>
        <MessageArea banners={state.banners} announcement={state.announcement} onDismiss={store.dismiss} />

        <fieldset>
          <legend>
            <h2>Sound</h2>
          </legend>
          <div class="field">
            <label for="waveform">Waveform</label>
            <select
              id="waveform"
              aria-describedby="waveform-help"
              value={oscillator.waveform}
              onChange={(e) => store.setWaveform(e.currentTarget.value as Waveform)}
            >
              {WAVEFORMS.map((w) => (
                <option key={w} value={w}>
                  {WAVEFORM_LABELS[w]}
                </option>
              ))}
            </select>
            <p id="waveform-help" class="help">
              The basic character of the sound, from smooth (sine) to buzzy (sawtooth).
            </p>
          </div>

          <NumberField
            key={`frequency-${revision}`}
            id="frequency"
            label="Frequency"
            unit="Hz"
            unitSpoken="hertz"
            help="How high the note sounds."
            value={oscillator.frequency}
            error={fieldErrors.frequency}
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
            onChange={store.setFrequency}
            onError={(message) => store.setFieldError('frequency', message)}
          />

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
        </fieldset>

        <section class="panel" aria-labelledby="export-heading">
          <h2 id="export-heading">Export</h2>
          <p>
            Format: WAV, {sampleRate} Hz, {bitDepth}-bit, mono
          </p>
          <div class="field">
            <label for="file-name">File name</label>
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
              The name of the saved file. “.wav” is added if it’s missing.
            </p>
          </div>
          <button
            type="button"
            class="primary"
            aria-disabled={blocked || busy ? 'true' : undefined}
            aria-busy={busy ? 'true' : undefined}
            onClick={() => void onExport()}
          >
            Export WAV
          </button>
        </section>
      </main>

      <footer>
        v{__APP_VERSION__} · MIT licence · <a href="https://github.com/141138125519/MagpieSfx">GitHub</a>
      </footer>
    </div>
  );
}
