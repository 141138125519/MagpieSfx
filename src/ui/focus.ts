/**
 * Moves focus to an element, first opening any collapsed panel around it,
 * so focus never goes to something hidden (D-55).
 */
export function focusField(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) {
    if (!d.open) d.open = true;
  }
  el.focus();
}
