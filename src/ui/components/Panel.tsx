import type { ComponentChildren } from 'preact';
import { SummaryTip } from './HelpIcon';

interface Props {
  /** Gives the panel the id `{id}-panel` and its heading `{id}-heading`. */
  id: string;
  title: string;
  /** A short introduction, shown as a tooltip beside the heading (D-60). */
  help?: ComponentChildren;
  children: ComponentChildren;
}

/**
 * A Sound design panel (spec section 8.2): open at first, and collapsed with
 * its heading. Not remembered between loads (D-54). Focus going to a field
 * inside opens it again (see focusField).
 */
export function Panel({ id, title, help, children }: Props) {
  return (
    <details class="panel" id={`${id}-panel`} open>
      <summary class={help ? 'tip-host' : undefined} aria-describedby={help ? `${id}-help` : undefined}>
        <h2 id={`${id}-heading`}>{title}</h2>
        {help && <SummaryTip id={`${id}-help`} help={help} />}
      </summary>
      {children}
    </details>
  );
}
