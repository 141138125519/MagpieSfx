// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App, NARROW_NOTICE } from '../src/ui/App';
import { createStore, type Store } from '../src/ui/store';

const player = { play: vi.fn(() => Promise.resolve(true)), stop: vi.fn() };
const fakeRender = vi.fn(() =>
  Promise.resolve({ samples: new Float32Array(22050), peak: 0.5, renderMs: 1, buildMs: 0, audioSeconds: 0.5 }),
);
let store: Store;

beforeEach(() => {
  store = createStore(player, fakeRender);
  render(<App store={store} />);
});
afterEach(cleanup);

const click = (name: string) => act(() => void fireEvent.click(screen.getByRole('button', { name })));
const PANELS = ['Oscillators', 'Noise', 'Filter', 'Modulation', 'Effects'];
const panel = (name: string) => document.getElementById(`${name.toLowerCase()}-panel`) as HTMLDetailsElement;
const diagnostics = () => document.getElementById('diagnostics') as HTMLDetailsElement;
const toggle = () => screen.getByRole('button', { name: 'Diagnostics' });
const axeCheck = async () => {
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations).toEqual([]);
};

it('has the landmarks and regions of the v1 layout, in reading order (spec sections 8.2 and 8.5)', () => {
  const order = [
    screen.getByRole('banner'),
    document.querySelector('section[aria-label="Messages"]')!,
    screen.getByRole('complementary', { name: 'Library' }),
    screen.getByRole('region', { name: 'Preview' }),
    screen.getByRole('region', { name: 'Export' }),
    screen.getByRole('region', { name: 'Sound design' }),
    diagnostics(),
    screen.getByRole('contentinfo'),
  ];
  order.slice(1).forEach((el, i) => {
    expect(order[i]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  const main = screen.getByRole('main');
  order.slice(2, 7).forEach((el) => expect(main.contains(el)).toBe(true));
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
});

it('puts Load patch, Save patch and Diagnostics in the header, with descriptions', () => {
  const header = within(screen.getByRole('banner'));
  expect(header.getAllByRole('button').map((b) => b.textContent)).toEqual(['Load patch', 'Save patch', 'Diagnostics']);
  expect(document.getElementById('save-patch-help')?.textContent).toBe(
    'Saves this sound as a file you can load later. It uses the file name from Export.',
  );
  expect(document.getElementById('load-patch-input')?.closest('header')).toBeTruthy();
  expect(header.getByText(NARROW_NOTICE)).toBeTruthy();
});

it('puts Duration at the top of Export, and has no Length panel', () => {
  const exportSection = screen.getByRole('region', { name: 'Export' });
  expect(exportSection.querySelector('input[type="text"]')?.id).toBe('duration');
  expect(screen.queryByRole('region', { name: 'Length' })).toBeNull();
});

it('shows the Sound design panels open, in two columns, each with an h2', () => {
  const columns = screen.getByRole('region', { name: 'Sound design' }).querySelectorAll('.sound-column');
  expect([...columns].map((c) => [...c.children].map((p) => p.querySelector('summary h2')?.textContent))).toEqual([
    ['Oscillators', 'Noise', 'Filter'],
    ['Modulation', 'Effects'],
  ]);
  PANELS.forEach((name) => {
    expect(panel(name).open).toBe(true);
    expect(screen.getByRole('heading', { name, level: 2 })).toBeTruthy();
  });
  expect(screen.getByRole('group', { name: 'Filter' })).toBeTruthy();
});

it('opens a collapsed panel when Play sends focus to a field in it', async () => {
  await act(() => store.setFieldError('osc-1-frequency', 'Enter a number.'));
  panel('Oscillators').open = false;
  await click('Play');
  expect(panel('Oscillators').open).toBe(true);
  expect(document.activeElement?.id).toBe('osc-1-frequency');
});

it('opens a collapsed panel when Add puts focus on a new card', async () => {
  panel('Modulation').open = false;
  await click('Add LFO');
  expect(panel('Modulation').open).toBe(true);
  expect(document.activeElement?.id).toMatch(/^mod-\d+-target$/);
});

it('opens Diagnostics from the header and goes to it; closing leaves focus on the button (D-53)', async () => {
  const scroll = vi.fn();
  diagnostics().scrollIntoView = scroll;
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(toggle().getAttribute('aria-controls')).toBe('diagnostics');
  await click('Diagnostics');
  expect(diagnostics().open).toBe(true);
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(diagnostics().querySelector('summary'));
  expect(scroll).toHaveBeenCalled();
  await axeCheck();

  toggle().focus();
  await click('Diagnostics');
  expect(diagnostics().open).toBe(false);
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(toggle());
});

it('keeps the header button in step when the panel is opened from its own summary', async () => {
  diagnostics().open = true;
  await act(() => void diagnostics().dispatchEvent(new Event('toggle')));
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  diagnostics().open = false;
  await act(() => void diagnostics().dispatchEvent(new Event('toggle')));
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
});

it('has no axe violations with every panel collapsed and a field error', async () => {
  await act(() => store.setFieldError('noise-gain', 'Enter a number.'));
  PANELS.forEach((name) => (panel(name).open = false));
  await axeCheck();
});

it('lets Presets and History be collapsed, both open at first, each with its h3', async () => {
  for (const [id, name] of [
    ['presets-group', 'Presets'],
    ['history-group', 'History'],
  ] as const) {
    const group = document.getElementById(id) as HTMLDetailsElement;
    expect(group.open).toBe(true);
    expect(group.closest('aside')).toBeTruthy();
    expect(group.querySelector('summary h3')?.textContent).toBe(name);
    expect(screen.getByRole('heading', { name, level: 3 })).toBeTruthy();
  }
  await click('Play');
  await click('Stop');
  expect(within(document.getElementById('history-group')!).getByRole('list', { name: 'History' })).toBeTruthy();
});

it('has no axe violations with Presets and History collapsed', async () => {
  await click('Play');
  await click('Stop');
  (document.getElementById('presets-group') as HTMLDetailsElement).open = false;
  (document.getElementById('history-group') as HTMLDetailsElement).open = false;
  await axeCheck();
});

it("shows every field's help text as a tooltip, still linked as its description (D-59)", () => {
  const main = screen.getByRole('main');
  expect(main.closest('.tips')).toBeTruthy();
  const ids = ['duration', 'sample-rate', 'bit-depth', 'file-name', 'osc-1-waveform', 'osc-1-frequency', 'noise-type', 'noise-gain', 'auto-play', 'filter-on'];
  for (const id of ids) {
    const help = document.getElementById(`${id}-help`)!;
    expect(help.parentElement?.classList.contains('field')).toBe(true);
    expect(main.contains(help)).toBe(true);
    expect(document.getElementById(id)!.getAttribute('aria-describedby')).toContain(`${id}-help`);
  }
});

it('shows the help for buttons as tooltips, each beside an "i" icon and linked as a description (D-60)', () => {
  const buttons: [string, string][] = [
    ['load-patch', 'load-patch-help'],
    ['save-patch', 'save-patch-help'],
    ['play', 'play-help'],
    ['randomise', 'randomise-help'],
    ['add-oscillator', 'add-oscillator-help'],
    ['add-lfo', 'add-modulator-help'],
    ['add-envelope', 'add-modulator-help'],
    ['add-effect', 'add-effect-help'],
  ];
  for (const [button, help] of buttons) {
    const host = document.getElementById(button)!.closest('.tip-host')!;
    expect(host, button).toBeTruthy();
    expect(document.getElementById(button)!.getAttribute('aria-describedby')).toBe(help);
    expect(host.querySelector(':scope > .help')?.id).toBe(help);
    expect(host.querySelector(':scope > .tip-icon')?.getAttribute('aria-hidden')).toBe('true');
  }
  // Near the right edge, so they open leftwards.
  expect(document.getElementById('save-patch')!.closest('.tip-end')).toBeTruthy();
  // Shown only as a tooltip now: no help text sits loose on the page.
  const loose = [...document.querySelectorAll('.page .help')].filter(
    (h) => !h.parentElement!.matches('.tip-host, .field') && !h.classList.contains('visually-hidden'),
  );
  expect(loose.map((h) => h.textContent)).toEqual(['Sounds you play or export appear here.']);
});

it("shows panel introductions as tooltips in the summary, read as its description but not its name (D-60)", () => {
  const summaries: [string, string, string][] = [
    ['modulation-panel', 'modulation-help', 'Modulators change a setting while the sound plays.'],
    ['effects-panel', 'effects-help', 'Effects change the whole sound, in order from the first to the last.'],
    ['history-group', 'history-help', 'History lasts until you close the tab, and keeps the last 20 sounds.'],
    ['diagnostics', 'diagnostics-help', 'Timings from this browser, to help measure delay and render speed. They stay on this device and are cleared when you reload the page.'],
  ];
  for (const [details, help, text] of summaries) {
    const summary = document.getElementById(details)!.querySelector('summary')!;
    expect(summary.classList.contains('tip-host')).toBe(true);
    expect(summary.getAttribute('aria-describedby')).toBe(help);
    const tip = document.getElementById(help)!;
    expect(tip.parentElement).toBe(summary);
    expect(tip.textContent).toBe(text);
    expect(tip.getAttribute('aria-hidden')).toBe('true');
  }
  // No tooltip on a panel without an introduction.
  expect(document.getElementById('oscillators-panel')!.querySelector('summary')!.getAttribute('aria-describedby')).toBeNull();
});

it("doesn't toggle a panel when its icon or tooltip is clicked", async () => {
  const panel = document.getElementById('modulation-panel') as HTMLDetailsElement;
  const summary = panel.querySelector('summary')!;
  for (const el of [summary.querySelector('.tip-icon')!, document.getElementById('modulation-help')!]) {
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    el.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  }
});

it('hides a button tooltip with Escape', () => {
  const play = document.getElementById('play')!;
  fireEvent.keyDown(play, { key: 'Escape' });
  expect(play.closest('.tip-host')!.classList.contains('tip-dismissed')).toBe(true);
  fireEvent.focusOut(play, { relatedTarget: document.getElementById('randomise') });
  expect(play.closest('.tip-host')!.classList.contains('tip-dismissed')).toBe(false);
});

it('hides a tooltip with Escape in a Sound design field too', () => {
  const box = document.getElementById('osc-1-frequency')!;
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(box.closest('.field')!.classList.contains('tip-dismissed')).toBe(true);
});

it('hides a tooltip with Escape until focus or the pointer leaves its field', () => {
  const box = document.getElementById('file-name')!;
  const field = box.closest('.field')!;
  box.focus();
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(field.classList.contains('tip-dismissed')).toBe(true);
  // Moving within the field keeps it hidden.
  fireEvent.mouseOut(box, { relatedTarget: field.querySelector('label') });
  expect(field.classList.contains('tip-dismissed')).toBe(true);
  fireEvent.focusOut(box, { relatedTarget: document.getElementById('export') });
  expect(field.classList.contains('tip-dismissed')).toBe(false);

  fireEvent.keyDown(box, { key: 'Escape' });
  fireEvent.mouseOut(box, { relatedTarget: document.body });
  expect(field.classList.contains('tip-dismissed')).toBe(false);
});

it('restores the last value as well when Escape is pressed in Duration', () => {
  const box = document.getElementById('duration') as HTMLInputElement;
  act(() => void fireEvent.input(box, { target: { value: '9' } }));
  act(() => void fireEvent.keyDown(box, { key: 'Escape' }));
  expect(box.value).toBe('0.50');
  expect(box.closest('.field')!.classList.contains('tip-dismissed')).toBe(true);
});

it('gives every field with a tooltip an "i" icon, hidden from screen readers and out of the Tab order', () => {
  const fields = [...document.querySelectorAll('main .field')].filter((f) => f.querySelector(':scope > .help'));
  expect(fields.length).toBeGreaterThan(10);
  for (const field of fields) {
    const icon = field.querySelector(':scope > .tip-icon');
    expect(icon, field.querySelector('.help')!.id).toBeTruthy();
    expect(icon!.getAttribute('aria-hidden')).toBe('true');
    expect(icon!.getAttribute('tabindex')).toBeNull();
    // Not inside the label, so it isn't part of the field's name and pointing at it doesn't toggle a checkbox.
    expect(icon!.closest('label')).toBeNull();
  }
  expect(screen.getByRole('checkbox', { name: 'Auto-play' })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'File name' })).toBeTruthy();
});
