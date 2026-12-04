import { useEffect, useRef } from 'preact/hooks';
import { PROBLEMS_INTRO } from '../../errors/messages';
import type { Problems } from '../store';

interface Props {
  problems: Problems;
  /** Called once, on Close, Escape or the dialog closing any other way. */
  onClose: () => void;
}

/**
 * E-PATCH-INVALID: every problem in a patch file, as path and message
 * (spec sections 9.2 and 9.5). Opened as a modal, with focus on its heading
 * so screen readers start at the top of the list.
 */
export function ProblemsDialog({ problems, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const finished = useRef(false);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    heading.current?.focus();
    // A late close event from this dialog must not close the next one.
    return () => {
      finished.current = true;
    };
  }, []);

  // Browsers can fire the close event some time after close(), so Close and
  // Escape finish straight away rather than waiting for it.
  function finish() {
    if (finished.current) return;
    finished.current = true;
    if (dialog.current?.open) dialog.current.close();
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      class="problems"
      aria-labelledby="problems-heading"
      aria-describedby="problems-intro"
      onCancel={(event) => {
        event.preventDefault();
        finish();
      }}
      onClose={finish}
    >
      <h2 id="problems-heading" tabIndex={-1} ref={heading}>
        {problems.title}
      </h2>
      <p id="problems-intro">{PROBLEMS_INTRO}</p>
      <ul class="problems-list">
        {problems.items.map(({ path, message }, i) => (
          <li key={i}>
            <code>{path}</code> <span>{message}</span>
          </li>
        ))}
      </ul>
      <div class="button-row">
        <button id="problems-close" type="button" onClick={finish}>
          Close
        </button>
      </div>
    </dialog>
  );
}
