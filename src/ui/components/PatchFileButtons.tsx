/** The hidden file input that Load patch opens. */
export const LOAD_PATCH_INPUT = 'load-patch-input';

interface Props {
  onSavePatch: () => void;
  onLoadPatch: (file: File) => void;
}

/**
 * Save patch and Load patch, in the header (spec section 8.2, D-52). Their
 * help texts are descriptions, hidden on screen to keep the header to one line.
 */
export function PatchFileButtons({ onSavePatch, onLoadPatch }: Props) {
  return (
    <>
      <button
        id="load-patch"
        type="button"
        aria-describedby="load-patch-help"
        onClick={() => document.getElementById(LOAD_PATCH_INPUT)?.click()}
      >
        Load patch
      </button>
      <button id="save-patch" type="button" aria-describedby="save-patch-help" onClick={onSavePatch}>
        Save patch
      </button>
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
      <span id="load-patch-help" class="visually-hidden">
        Opens a saved patch file. The current sound is added to History first.
      </span>
      <span id="save-patch-help" class="visually-hidden">
        Saves this sound as a file you can load later. It uses the file name from Export.
      </span>
    </>
  );
}
