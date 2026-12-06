import { historyLabel, type HistoryEntry } from '../../storage/history';
import { SummaryTip } from './HelpIcon';

interface Props {
  history: readonly HistoryEntry[];
  onLoadDefault: () => void;
  onLoadHistory: (id: string) => void;
}

/**
 * Presets and the session's History (FR-12, D-38), in the left column (spec
 * section 8.2). Each list can be collapsed; both start open and aren't remembered.
 */
export function LibraryPanel({ history, onLoadDefault, onLoadHistory }: Props) {
  return (
    <aside class="panel library" aria-labelledby="library-heading">
      <h2 id="library-heading">Library</h2>
      <details class="library-group" id="presets-group" open>
        <summary>
          <h3 id="presets-heading">Presets</h3>
        </summary>
        <ul class="library-list" aria-labelledby="presets-heading">
          <li>
            <button id="preset-default" type="button" onClick={onLoadDefault}>
              Default
            </button>
          </li>
        </ul>
      </details>
      <details class="library-group" id="history-group" open>
        <summary class="tip-host" aria-describedby="history-help">
          <h3 id="history-heading">History</h3>
          <SummaryTip id="history-help" help="History lasts until you close the tab, and keeps the last 20 sounds." />
        </summary>
        {history.length === 0 ? (
          <p class="help">Sounds you play or export appear here.</p>
        ) : (
          <ul class="library-list" aria-labelledby="history-heading">
            {history.map((entry) => (
              <li key={entry.id}>
                <button id={`history-${entry.id}`} type="button" onClick={() => onLoadHistory(entry.id)}>
                  {historyLabel(entry)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </details>
    </aside>
  );
}
