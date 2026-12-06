import { useEffect, useRef, useState } from 'preact/hooks';
import { formatMs, oneDecimal, type Diagnostics } from '../../diagnostics/diagnostics';
import { SummaryTip } from './HelpIcon';

interface Props {
  diagnostics: Diagnostics;
  /** Copy as JSON's text. */
  json: () => string;
  /** Says something through the page's status region. */
  announce: (text: string) => void;
  /** Called when the panel opens or closes, however that happened. */
  onToggle: (open: boolean) => void;
}

export const COPIED = 'Diagnostics copied.';
export const COPY_FAILED = "Couldn't copy. The diagnostics are selected below; copy them yourself.";
const NONE_YET = 'None yet';
const NOT_STARTED = 'Not started yet: press Play';

/**
 * Timings and audio device details, to measure latency and render speed
 * (FR-15, BR-10, spec section 10). Closed until opened, here or with the
 * header's Diagnostics button. Nothing here is a
 * live region, so new numbers don't interrupt editing.
 */
export function DiagnosticsPanel({ diagnostics, json, announce, onToggle }: Props) {
  const { lastRender, lastExport, lastPlay, liveContext, recent } = diagnostics;
  const [fallback, setFallback] = useState<string | null>(null);
  const fallbackBox = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (fallback === null) return;
    fallbackBox.current?.focus();
    fallbackBox.current?.select();
  }, [fallback]);

  async function copy() {
    const text = json();
    try {
      // Throws where the clipboard isn't available, as well as when the browser refuses.
      await navigator.clipboard.writeText(text);
      setFallback(null);
      announce(COPIED);
    } catch {
      setFallback(text);
      announce(COPY_FAILED);
    }
  }

  const rows: [string, string][] = [
    [
      'Last render',
      lastRender ? `${formatMs(lastRender.renderMs)} (${lastRender.kind})` : NONE_YET,
    ],
    ['Graph build', lastRender ? formatMs(lastRender.buildMs) : NONE_YET],
    ['Audio length', lastRender ? `${lastRender.audioSeconds.toFixed(3)} s` : NONE_YET],
    [
      'Real-time ratio',
      !lastRender ? NONE_YET : lastRender.realtimeRatio === null ? 'n/a' : `${oneDecimal(lastRender.realtimeRatio)}× real time`,
    ],
    [
      'Play start delay',
      lastPlay ? `${formatMs(lastPlay.delayMs)} (${lastPlay.reused ? 'waveform render reused' : 'rendered for Play'})` : NONE_YET,
    ],
    ['Export render', lastExport ? formatMs(lastExport.renderMs) : NONE_YET],
    ['WAV encode', lastExport ? formatMs(lastExport.encodeMs) : NONE_YET],
    [
      'File size',
      lastExport ? `${oneDecimal(lastExport.fileKB)} KB (${lastExport.sampleRate} Hz, ${lastExport.bitDepth}-bit)` : NONE_YET,
    ],
    ['Audio device sample rate', liveContext ? `${liveContext.sampleRate} Hz` : NOT_STARTED],
    ['Base latency', liveContext ? formatMs(liveContext.baseLatencyMs) : NOT_STARTED],
    ['Output latency', liveContext ? formatMs(liveContext.outputLatencyMs) : NOT_STARTED],
  ];

  return (
    <details class="panel diagnostics" id="diagnostics" onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary class="tip-host" aria-describedby="diagnostics-help">
        <h2 id="diagnostics-heading">Diagnostics</h2>
        <SummaryTip
          id="diagnostics-help"
          help="Timings from this browser, to help measure delay and render speed. They stay on this device and are cleared when you reload the page."
        />
      </summary>
      <table aria-labelledby="diagnostics-heading">
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 id="recent-heading">Last 10 timings</h3>
      {recent.length === 0 ? (
        <p>{NONE_YET}</p>
      ) : (
        <ol class="recent" aria-labelledby="recent-heading">
          {recent.map(({ name, ms }, i) => (
            <li key={i}>
              {name} {formatMs(ms)}
            </li>
          ))}
        </ol>
      )}
      <div class="button-row">
        <button type="button" id="copy-diagnostics" onClick={() => void copy()}>
          Copy as JSON
        </button>
      </div>
      {fallback !== null && (
        <div class="field">
          <label for="diagnostics-json">Diagnostics as JSON</label>
          <textarea id="diagnostics-json" ref={fallbackBox} readOnly rows={12} value={fallback} />
        </div>
      )}
    </details>
  );
}
