/**
 * Moves focus to an element, first showing whatever hides it: a collapsed
 * panel around it (D-55) or a Sound design tab that isn't selected (D-61).
 * So focus never goes to something hidden.
 */
export function focusField(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) {
    if (!d.open) d.open = true;
  }
  const panel = el.closest<HTMLElement>('[role="tabpanel"]');
  if (panel?.hidden) {
    // Shown at once so the focus below works; selecting the tab updates the rest.
    panel.hidden = false;
    document.getElementById(panel.getAttribute('aria-labelledby') ?? '')?.click();
  }
  el.focus();
}
