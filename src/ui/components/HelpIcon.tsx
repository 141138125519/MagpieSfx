import type { ComponentChildren } from 'preact';

/** Clicking help shouldn't do anything else, such as toggle the panel it sits in. */
const ignoreClick = (event: MouseEvent) => event.preventDefault();

/**
 * Shows the help tooltip next to it while pointed at (D-59). Hidden from
 * screen readers and out of the Tab order, because the help text is already
 * the description of the field, button or panel heading it belongs to, and is
 * shown when that has keyboard focus.
 */
export function HelpIcon() {
  return (
    <span class="tip-icon" aria-hidden="true" onClick={ignoreClick}>
      i
    </span>
  );
}

interface TipProps {
  /** The help text's id, which the button or buttons inside use in `aria-describedby`. */
  id: string;
  help: ComponentChildren;
  /** Opens the tooltip leftwards from the right edge, for controls near the right of the page. */
  end?: boolean;
  children: ComponentChildren;
}

/** One or more buttons, their "i" icon and the help tooltip they share (D-60). */
export function ButtonTip({ id, help, end, children }: TipProps) {
  return (
    <div class={`tip-host button-tip${end ? ' tip-end' : ''}`}>
      {children}
      <HelpIcon />
      <span id={id} class="help">
        {help}
      </span>
    </div>
  );
}

/**
 * The icon and tooltip inside a panel's `<summary>`, which must have the
 * `tip-host` class and `aria-describedby={id}` (D-60). The text is hidden from
 * screen readers here so it isn't added to the heading's name; it is still read
 * as the summary's description.
 */
export function SummaryTip({ id, help }: { id: string; help: ComponentChildren }) {
  return (
    <>
      <HelpIcon />
      <span id={id} class="help" aria-hidden="true" onClick={ignoreClick}>
        {help}
      </span>
    </>
  );
}
