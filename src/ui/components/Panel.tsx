import type { ComponentChildren } from 'preact';

interface Props {
  /** Gives the panel the id `{id}-panel` and its heading `{id}-heading`. */
  id: string;
  title: string;
  children: ComponentChildren;
}

/**
 * A Sound design panel (spec section 8.2): open at first, and collapsed with
 * its heading. Not remembered between loads (D-54). Focus going to a field
 * inside opens it again (see focusField).
 */
export function Panel({ id, title, children }: Props) {
  return (
    <details class="panel" id={`${id}-panel`} open>
      <summary>
        <h2 id={`${id}-heading`}>{title}</h2>
      </summary>
      {children}
    </details>
  );
}
