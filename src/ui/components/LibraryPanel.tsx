import { historyLabel, type HistoryEntry } from '../../storage/history';

interface Props {
  history: readonly HistoryEntry[];
  onLoadDefault: () => void;
  onLoadHistory: (id: string) => void;
  onSavePatch: () => void;
}

/** Presets and the session's History (FR-12, D-38). */
export function LibraryPanel({ history, onLoadDefault, onLoadHistory, onSavePatch }: Props) {
  return (
    <section class="panel" aria-labelledby="library-heading">
      <h2 id="library-heading">Library</h2>
      <h3 id="presets-heading">Presets</h3>
      <ul class="library-list" aria-labelledby="presets-heading">
        <li>
          <button id="preset-default" type="button" onClick={onLoadDefault}>
            Default
          </button>
        </li>
      </ul>
      <h3 id="history-heading">History</h3>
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
      <p class="help">History lasts until you close the tab, and keeps the last 20 sounds.</p>
      <h3 id="patch-files-heading">Patch files</h3>
      <div class="button-row">
        <button id="save-patch" type="button" aria-describedby="save-patch-help" onClick={onSavePatch}>
          Save patch
        </button>
      </div>
      <p id="save-patch-help" class="help">
        Saves this sound as a file you can load later. It uses the file name from Export.
      </p>
    </section>
  );
}
