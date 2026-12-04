import { historyLabel, type HistoryEntry } from '../../storage/history';

interface Props {
  history: readonly HistoryEntry[];
  onLoadDefault: () => void;
  onLoadHistory: (id: string) => void;
  onSavePatch: () => void;
  onLoadPatch: (file: File) => void;
}

/** The hidden file input that Load patch opens. */
export const LOAD_PATCH_INPUT = 'load-patch-input';

/** Presets and the session's History (FR-12, D-38). */
export function LibraryPanel({ history, onLoadDefault, onLoadHistory, onSavePatch, onLoadPatch }: Props) {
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
        <button
          id="load-patch"
          type="button"
          aria-describedby="load-patch-help"
          onClick={() => document.getElementById(LOAD_PATCH_INPUT)?.click()}
        >
          Load patch
        </button>
      </div>
      {/* Hidden, and out of the tab order: the Load patch button opens it (D-45). */}
      <input
        id={LOAD_PATCH_INPUT}
        type="file"
        accept=".json,application/json"
        hidden
        tabIndex={-1}
        aria-label="Patch file to load"
        onChange={(event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          // Cleared, so choosing the same file again still loads it.
          input.value = '';
          if (file) onLoadPatch(file);
        }}
      />
      <p id="save-patch-help" class="help">
        Save patch saves this sound as a file you can load later. It uses the file name from Export.
      </p>
      <p id="load-patch-help" class="help">
        Load patch opens a saved patch file. The current sound is added to History first.
      </p>
    </section>
  );
}
