// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/App';
import { createStore, type Store } from '../src/ui/store';

const player = { play: vi.fn(() => Promise.resolve()), stop: vi.fn() };
const fakeRender = vi.fn(() => Promise.resolve({ samples: new Float32Array(22050), peak: 10 ** (-3.1 / 20), renderMs: 1, buildMs: 0, audioSeconds: 0 }));
let store: Store;

beforeEach(() => {
  store = createStore(player, fakeRender);
  render(<App store={store} />);
});
afterEach(cleanup);

const click = (name: string) => act(() => void fireEvent.click(screen.getByRole('button', { name })));
/** Shows a Sound design tab (D-61). Its name may end with "(needs fixing)". */
const showTab = (name: string) =>
  act(() => void fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) })));
const box = (id: string) => document.getElementById(id) as HTMLInputElement;
function type(id: string, value: string) {
  act(() => void fireEvent.input(box(id), { target: { value } }));
  act(() => void fireEvent.keyDown(box(id), { key: 'Enter' }));
}

it('moves focus to a new oscillator', async () => {
  await click('Add oscillator');
  expect(screen.getByRole('group', { name: 'Oscillator 2' })).toBeTruthy();
  expect(document.activeElement?.id).toBe('osc-2-waveform');
});

it('moves focus to the next card after Remove, or the last one', async () => {
  await click('Add oscillator');
  await click('Add oscillator');
  await click('Remove oscillator 2');
  expect(document.activeElement?.id).toBe('osc-3-waveform');
  await click('Remove oscillator 2');
  expect(document.activeElement?.id).toBe('osc-1-waveform');
  expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
});

it('keeps typed text and errors with their own card', async () => {
  await click('Add oscillator');
  type('osc-2-frequency', 'abc');
  expect(box('osc-2-frequency').getAttribute('aria-invalid')).toBe('true');
  await click('Remove oscillator 1');
  expect(box('osc-2-frequency').value).toBe('abc');
  expect(box('osc-2-frequency').getAttribute('aria-invalid')).toBe('true');
});

it('keeps the Add button focusable at the limit', async () => {
  for (let i = 0; i < 3; i++) await click('Add oscillator');
  const add = screen.getByRole('button', { name: 'Add oscillator' });
  expect(add.getAttribute('aria-disabled')).toBe('true');
  await click('Add oscillator');
  expect(store.get().patch.oscillators).toHaveLength(4);
});

it('checks noise volume and moves focus to it on Play', async () => {
  type('noise-gain', '2');
  expect(screen.getByText('Enter a value between 0 and 1.')).toBeTruthy();
  await click('Play');
  expect(player.play).not.toHaveBeenCalled();
  expect(document.activeElement?.id).toBe('noise-gain');
  type('noise-gain', '0.5');
  expect(store.get().patch.noise.gain).toBe(0.5);
});

it('shows filter controls only while it is on, and keeps focus on the box', async () => {
  await showTab('Filter');
  const on = screen.getByRole('checkbox', { name: 'Use filter' });
  expect(document.getElementById('filter-frequency')).toBeNull();
  on.focus();
  await act(() => void fireEvent.click(on));
  expect(box('filter-frequency').value).toBe('2000');
  expect(document.activeElement).toBe(on);
  type('filter-frequency', '500');
  await act(() => void fireEvent.click(on));
  expect(document.getElementById('filter-frequency')).toBeNull();
  await act(() => void fireEvent.click(on));
  expect(box('filter-frequency').value).toBe('500');
});

it('focuses an invalid cutoff on Play', async () => {
  await showTab('Filter');
  await act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Use filter' })));
  type('filter-frequency', '5');
  await click('Play');
  expect(document.activeElement?.id).toBe('filter-frequency');
});

it.each([0, 3])('has no axe violations with %d added oscillators and an error', async (added) => {
  for (let i = 0; i < added; i++) await click('Add oscillator');
  if (added) await showTab('Filter');
  if (added) await act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Use filter' })));
  if (added) type('filter-q', '50');
  type('noise-gain', '2');
  // Needs a real page layout, which happy-dom does not have.
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join()}`)).toEqual([]);
});

it('moves focus to a new LFO, then to the next card or Add after Remove', async () => {
  await showTab('Modulation');
  await click('Add LFO');
  expect(screen.getByRole('group', { name: 'Modulator 1: LFO' })).toBeTruthy();
  const [first] = store.get().modulatorIds;
  expect(document.activeElement?.id).toBe(`mod-${first}-target`);
  await click('Add LFO');
  const [, second] = store.get().modulatorIds;
  await click('Remove modulator 1');
  expect(document.activeElement?.id).toBe(`mod-${second}-target`);
  await click('Remove modulator 1');
  expect(document.activeElement?.id).toBe('add-lfo');
});

it('lists only the targets the sound has, with plain names', async () => {
  await showTab('Modulation');
  await click('Add LFO');
  const target = () => document.getElementById(`mod-${store.get().modulatorIds[0]}-target`) as HTMLSelectElement;
  const names = () => [...target().options].map((o) => o.text);
  expect(names()).toEqual(['Master volume', 'Oscillator 1 pitch', 'Oscillator 1 volume', 'Noise volume']);
  expect(target().value).toBe('oscillators.0.frequency');
  await showTab('Filter');
  await act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Use filter' })));
  expect(names()).toContain('Filter cutoff');
  await act(() => void fireEvent.change(target(), { target: { value: 'filter.frequency' } }));
  expect(store.get().patch.modulation[0]!.target).toBe('filter.frequency');
  // Turning the filter off removes the LFO and says so.
  await act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Use filter' })));
  await showTab('Modulation');
  expect(screen.queryByRole('group', { name: 'Modulator 1: LFO' })).toBeNull();
  expect(screen.getByText('Removed 1 modulator that controlled Filter cutoff.')).toBeTruthy();
});

it('checks LFO rate and focuses it on Play', async () => {
  await showTab('Modulation');
  await click('Add LFO');
  const rate = `mod-${store.get().modulatorIds[0]}-rate`;
  type(rate, '60');
  expect(screen.getByText('Enter a value between 0.1 and 50 Hz.')).toBeTruthy();
  await click('Play');
  expect(document.activeElement?.id).toBe(rate);
  type(rate, '3');
  expect(store.get().patch.modulation[0]).toMatchObject({ rate: 3 });
});

it('keeps Add LFO focusable at the limit', async () => {
  await showTab('Modulation');
  for (let i = 0; i < 9; i++) await click('Add LFO');
  expect(store.get().patch.modulation).toHaveLength(8);
  expect(screen.getByRole('button', { name: 'Add LFO' }).getAttribute('aria-disabled')).toBe('true');
});

it('has no axe violations with LFO cards and an error', async () => {
  await showTab('Modulation');
  await click('Add LFO');
  await click('Add LFO');
  type(`mod-${store.get().modulatorIds[1]}-depth`, '2');
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join()}`)).toEqual([]);
});

it('adds an envelope, shows taken targets as unavailable, and hides depth on a volume', async () => {
  await showTab('Modulation');
  await click('Add envelope');
  expect(screen.getByRole('group', { name: 'Modulator 1: Envelope' })).toBeTruthy();
  await click('Add envelope');
  const [first, second] = store.get().modulatorIds;
  expect(document.activeElement?.id).toBe(`mod-${second}-target`);
  const target = document.getElementById(`mod-${second}-target`) as HTMLSelectElement;
  const master = [...target.options].find((o) => o.value === 'master.gain')!;
  expect([master.disabled, master.text]).toEqual([true, 'Master volume (has an envelope)']);
  expect(box(`mod-${second}-depth`)).toBeTruthy();
  expect(document.getElementById(`mod-${first}-depth`)).toBeNull();
  await act(() => void fireEvent.change(target, { target: { value: 'noise.gain' } }));
  expect(document.getElementById(`mod-${second}-depth`)).toBeNull();
});

it('shows a too-long envelope once on its card, linked to the times, and focuses Attack', async () => {
  await showTab('Modulation');
  await click('Add envelope');
  const [id] = store.get().modulatorIds;
  type('duration', '0.1');
  const timing = document.getElementById(`mod-${id}-timing`)!;
  expect(timing.textContent).toContain('add up to 0.21 s, which is longer than the sound (0.1 s)');
  for (const field of ['attack', 'decay', 'release']) {
    expect(box(`mod-${id}-${field}`).getAttribute('aria-describedby')).toContain(`mod-${id}-timing`);
    expect(box(`mod-${id}-${field}`).getAttribute('aria-invalid')).toBe('true');
  }
  expect(box(`mod-${id}-sustain`).getAttribute('aria-invalid')).toBeNull();
  expect(screen.getByRole('button', { name: 'Play' }).getAttribute('aria-disabled')).toBe('true');
  await click('Play');
  expect(document.activeElement?.id).toBe(`mod-${id}-attack`);
  type(`mod-${id}-decay`, '0');
  type(`mod-${id}-release`, '0.05');
  expect(timing.textContent).toBe('');
});

it('has no axe violations with envelope cards and a timing error', async () => {
  await showTab('Modulation');
  await click('Add envelope');
  await click('Add envelope');
  await click('Add LFO');
  type('duration', '0.1');
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join()}`)).toEqual([]);
});

it('shows how many fields need fixing while a shorter sound flags an envelope', async () => {
  await showTab('Modulation');
  await click('Add envelope');
  const messages = document.querySelector<HTMLElement>('[aria-label=Messages]')!;
  expect(messages.hidden).toBe(true);
  type('duration', '0.1');
  expect(messages.hidden).toBe(false);
  expect(messages.textContent).toContain('1 field needs fixing before you can play or export.');
  expect(screen.queryByRole('button', { name: /Dismiss: Fix/ })).toBeNull();
  type('duration', '0.5');
  expect(messages.hidden).toBe(true);
});

it('adds an effect with the list and button, and moves focus to its first box', async () => {
  await showTab('Effects');
  expect((document.getElementById('effect-type') as HTMLSelectElement).value).toBe('distortion');
  await click('Add effect');
  const [id] = store.get().effectIds;
  expect(screen.getByRole('group', { name: 'Effect 1: Distortion' })).toBeTruthy();
  expect(document.activeElement?.id).toBe(`fx-${id}-amount`);
});

it('keeps focus on a Move button and marks the ends unavailable', async () => {
  await showTab('Effects');
  await click('Add effect');
  await click('Add effect');
  const [first, second] = store.get().effectIds;
  expect(screen.getByRole('button', { name: 'Move effect 1 up' }).getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRole('button', { name: 'Move effect 2 down' }).getAttribute('aria-disabled')).toBe('true');
  await click('Move effect 2 up');
  expect(store.get().effectIds).toEqual([second, first]);
  expect(document.activeElement?.id).toBe(`fx-${second}-up`);
  expect(document.activeElement?.getAttribute('aria-disabled')).toBe('true');
  await click('Move effect 1 up');
  expect(store.get().effectIds).toEqual([second, first]);
  expect(document.activeElement?.id).toBe(`fx-${second}-up`);
});

it('moves focus to the next effect after Remove, or the list when none are left', async () => {
  await showTab('Effects');
  await click('Add effect');
  await click('Add effect');
  const [, second] = store.get().effectIds;
  await click('Remove effect 1');
  expect(document.activeElement?.id).toBe(`fx-${second}-amount`);
  await click('Remove effect 1');
  expect(document.activeElement?.id).toBe('effect-type');
});

it('keeps Add effect focusable at the limit, and has no axe violations with effects', async () => {
  await showTab('Effects');
  for (let i = 0; i < 7; i++) await click('Add effect');
  expect(store.get().patch.effects).toHaveLength(6);
  expect(screen.getByRole('button', { name: 'Add effect' }).getAttribute('aria-disabled')).toBe('true');
  type(`fx-${store.get().effectIds[0]}-mix`, '2');
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join()}`)).toEqual([]);
});

it('offers all three effects and shows the right boxes on each card', async () => {
  await showTab('Effects');
  const list = document.getElementById('effect-type') as HTMLSelectElement;
  expect([...list.options].map((o) => o.text)).toEqual(['Distortion', 'Delay', 'Reverb']);
  for (const value of ['delay', 'reverb']) {
    await act(() => void fireEvent.change(list, { target: { value } }));
    await click('Add effect');
  }
  const [delay, reverb] = store.get().effectIds;
  expect(screen.getByRole('group', { name: 'Effect 1: Delay' })).toBeTruthy();
  expect(document.activeElement?.id).toBe(`fx-${reverb}-decay`);
  expect(['time', 'feedback', 'mix'].map((f) => box(`fx-${delay}-${f}`).value)).toEqual(['0.15', '0.3', '0.3']);
  expect(box(`fx-${reverb}-decay`).value).toBe('1');
  type(`fx-${delay}-time`, '0.01');
  expect(screen.getByText('Enter a value between 0.02 and 1 s.')).toBeTruthy();
});

describe('waveform', () => {
  const canvas = () => screen.getByRole('img');
  const readout = () => document.getElementById('waveform-readout')!.textContent;

  it('sits in Preview, above Play', () => {
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(preview.contains(canvas())).toBe(true);
    expect(canvas().compareDocumentPosition(screen.getByRole('button', { name: 'Play' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is labelled with the length and peak after each render', async () => {
    expect(canvas().getAttribute('aria-label')).toBe('Waveform, not drawn yet');
    await act(() => store.refresh());
    expect(canvas().getAttribute('aria-label')).toBe('Waveform, 0.50 seconds, peak minus 3.1 decibels');
    expect(readout()).toBe('Length 0.50 s · Peak -3.1 dB');
  });

  it('shows the waveform is out of date while a field is invalid', async () => {
    await act(() => store.refresh());
    type('duration', 'abc');
    expect(canvas().getAttribute('aria-label')).toBe('Waveform out of date: fix the highlighted fields');
    expect(screen.getByText('Waveform out of date: fix the highlighted fields')).toBeTruthy();
    expect(readout()).toBe('Length 0.50 s · Peak -3.1 dB');
    type('duration', '0.5');
    expect(screen.queryByText('Waveform out of date: fix the highlighted fields')).toBeNull();
  });

  it('has no axe violations, drawn or out of date', async () => {
    await act(() => store.refresh());
    let result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
    type('duration', 'abc');
    result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
});

describe('Randomise', () => {
  it('sits beside Play, keeps focus, and replaces the cards', async () => {
    const button = screen.getByRole('button', { name: 'Randomise' });
    expect(button.closest('.button-row')).toBe(screen.getByRole('button', { name: 'Play' }).closest('.button-row'));
    expect(button.getAttribute('aria-describedby')).toBe('randomise-help');
    button.focus();
    type('osc-1-frequency', 'abc');
    button.focus();
    await click('Randomise');
    expect(document.activeElement).toBe(button);
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
    expect(box('osc-' + store.get().oscillatorIds[0] + '-frequency').value).toBe(String(store.get().patch.oscillators[0]!.frequency));
    expect(screen.getByRole('status').textContent).toContain('Sound randomised.');
  });

  it('has no axe violations after a few randomised sounds', async () => {
    for (let seed = 1; seed <= 5; seed++) act(() => store.randomise(seed * 977));
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
});

describe('Library', () => {
  const historyButtons = () => screen.queryAllByRole('button', { name: /^Default · \d\d:\d\d:\d\d$/ });

  it('is the left column before Preview, with an empty History', () => {
    const library = screen.getByRole('complementary', { name: 'Library' });
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(library.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Presets', level: 3 })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Presets' })).toBeTruthy();
    expect(screen.getByText('Sounds you play or export appear here.')).toBeTruthy();
    expect(historyButtons()).toHaveLength(0);
  });

  it('lists a played sound and loads it back, keeping focus on its button', async () => {
    await click('Play');
    await click('Stop');
    expect(historyButtons()).toHaveLength(1);
    expect(screen.getByRole('list', { name: 'History' })).toBeTruthy();
    type('osc-1-frequency', '600');
    const entry = historyButtons()[0]!;
    entry.focus();
    await act(() => void fireEvent.click(entry));
    expect(store.get().patch.oscillators[0]!.frequency).toBe(440);
    expect(historyButtons()).toHaveLength(2);
    expect(document.activeElement).toBe(entry);
    expect(screen.getByRole('status').textContent).toMatch(/Loaded Default · /);
  });

  it('moves focus on when a bad entry is removed', async () => {
    await click('Play');
    await click('Stop');
    const entry = historyButtons()[0]!;
    // Spoil the stored entry so it fails its check.
    (store.get().history[0]!.patch as { duration: number }).duration = 99;
    entry.focus();
    await act(() => void fireEvent.click(entry));
    expect(historyButtons()).toHaveLength(0);
    expect(document.activeElement?.id).toBe('preset-default');
  });

  it('loads the Default preset', async () => {
    type('osc-1-frequency', '600');
    await click('Default');
    expect(store.get().patch.oscillators[0]!.frequency).toBe(440);
    expect(historyButtons()).toHaveLength(1);
  });

  it('has no axe violations with History entries', async () => {
    await click('Play');
    await click('Stop');
    type('osc-1-frequency', '600');
    await click('Play');
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
});

describe('Save patch', () => {
  it('sits in the header, and focuses an invalid field instead of saving', async () => {
    const button = screen.getByRole('button', { name: 'Save patch' });
    expect(screen.getByRole('banner').contains(button)).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Patch files' })).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBe('save-patch-help');
    type('duration', 'abc');
    await click('Save patch');
    expect(document.activeElement?.id).toBe('duration');
  });

  it('explains that the File name names the sound, and has no axe violations', async () => {
    expect(document.getElementById('file-name-help')!.textContent).toContain('The name of this sound and its saved files.');
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
});

describe('Load patch', () => {
  // happy-dom changes import.meta.url, so this goes from the project folder.
  const fixture = (name: string) => readFileSync(`${process.cwd()}/tests/fixtures/${name}.magpiesfx.json`, 'utf8');
  async function choose(text: string) {
    const input = box('load-patch-input');
    const file = new File([text], 'test.magpiesfx.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      fireEvent.change(input);
      await vi.waitFor(() => expect(store.get().patch.name !== 'Default' || store.get().problems || store.get().banners.length).toBeTruthy());
    });
  }

  it('sits next to Save patch, with a hidden file input that it opens', async () => {
    const button = screen.getByRole('button', { name: 'Load patch' });
    expect(button.closest('.header-actions')).toBe(screen.getByRole('button', { name: 'Save patch' }).closest('.header-actions'));
    expect(button.getAttribute('aria-describedby')).toBe('load-patch-help');
    const input = box('load-patch-input');
    expect(input.type).toBe('file');
    expect(input.accept).toBe('.json,application/json');
    expect(input.hidden).toBe(true);
    const opened = vi.fn();
    input.addEventListener('click', opened);
    await click('Load patch');
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('loads the chosen file, even with an invalid field, and clears the input', async () => {
    type('duration', 'abc');
    await choose(fixture('11.3-laser-zap'));
    expect(store.get().patch.name).toBe('Laser zap');
    expect(box('file-name').value).toBe('laser-zap.wav');
    expect(box('duration').getAttribute('aria-invalid')).toBeNull();
    await showTab('Filter');
    expect(screen.getByRole('group', { name: 'Filter' })).toBeTruthy();
    expect(screen.getByText('Loaded Laser zap.', { selector: '.banner p' })).toBeTruthy();
    expect(box('load-patch-input').value).toBe('');
  });

  it('opens the problems dialog, and returns focus to Load patch when it closes', async () => {
    screen.getByRole('button', { name: 'Load patch' }).focus();
    await choose(fixture('11.6-broken'));
    const dialog = screen.getByRole('dialog', { name: "This patch file can't be loaded (10 problems)" }) as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(document.activeElement?.id).toBe('problems-heading');
    expect(dialog.getAttribute('aria-describedby')).toBe('problems-intro');
    expect(dialog.querySelectorAll('li')).toHaveLength(10);
    expect(dialog.querySelector('li')!.textContent).toBe('$.duration Duration must be between 0.01 and 5 seconds (found 7).');
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
    await click('Close');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.get().problems).toBeNull();
    expect(document.activeElement?.id).toBe('load-patch');
    expect(store.get().patch.name).toBe('Default');
  });

  it('closes the dialog on Escape too', async () => {
    await choose(fixture('11.6-broken'));
    const dialog = screen.getByRole('dialog') as HTMLDialogElement;
    await act(() => void dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(dialog.open).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.id).toBe('load-patch');
  });

  it('ignores a late close event from a dialog that has gone', async () => {
    await choose(fixture('11.6-broken'));
    const old = screen.getByRole('dialog') as HTMLDialogElement;
    await click('Close');
    await choose(fixture('11.6-broken'));
    expect(screen.getByRole('dialog')).not.toBe(old);
    await act(() => void old.dispatchEvent(new Event('close')));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(store.get().problems).not.toBeNull();
  });

  it('explains Load patch, and has no axe violations with a file error showing', async () => {
    expect(document.getElementById('load-patch-help')!.textContent).toBe(
      'Opens a saved patch file. The current sound is added to History first.',
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await choose('{oops');
    expect(screen.getByRole('button', { name: 'Choose another file' })).toBeTruthy();
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });
});

describe('Sample rate and bit depth (FR-13)', () => {
  const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
  const choose = (id: string, value: string) => act(() => void fireEvent.change(select(id), { target: { value } }));

  it('sits at the top of Export, with hints in the lists and help text', () => {
    const exportRegion = screen.getByRole('region', { name: 'Export' });
    const rate = screen.getByRole('combobox', { name: 'Sample rate' });
    const depth = screen.getByRole('combobox', { name: 'Bit depth' });
    expect(exportRegion.contains(rate) && exportRegion.contains(depth)).toBe(true);
    expect(rate.compareDocumentPosition(box('file-name')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...select('sample-rate').options].map((o) => o.text)).toEqual([
      '8000 Hz (telephone)',
      '11025 Hz (early games)',
      '22050 Hz (retro)',
      '44100 Hz (CD quality, default)',
      '48000 Hz (video)',
      '96000 Hz (studio)',
    ]);
    expect([...select('bit-depth').options].map((o) => o.text)).toEqual([
      '8-bit (retro, noisy)',
      '16-bit (CD quality, default)',
      '24-bit (studio)',
      '32-bit (largest files)',
    ]);
    expect(select('sample-rate').value).toBe('44100');
    expect(select('bit-depth').value).toBe('16');
    expect(document.getElementById('sample-rate-help')!.textContent).toContain('Every frequency must stay below half this rate.');
    expect(document.getElementById('bit-depth-help')!.textContent).toBe(
      'How finely each sample is stored. Lower depths add hiss and sound more retro.',
    );
    expect(screen.getByText('Format: WAV, mono')).toBeTruthy();
  });

  it('changes the patch when a list changes', async () => {
    await choose('sample-rate', '22050');
    await choose('bit-depth', '8');
    expect(store.get().patch.export).toEqual({ sampleRate: 22050, bitDepth: 8 });
  });

  it('flags a frequency above half a lower rate where it is, and has no axe violations', async () => {
    type('osc-1-frequency', '5000');
    await choose('sample-rate', '8000');
    const frequency = box('osc-1-frequency');
    expect(frequency.value).toBe('5000');
    expect(frequency.getAttribute('aria-invalid')).toBe('true');
    const message = document.getElementById(frequency.getAttribute('aria-describedby')!.split(' ').find((id) => id.endsWith('error'))!);
    expect(message?.textContent).toContain('At 8000 Hz, frequency must be below 4000 Hz.');
    expect(screen.getByText('1 field needs fixing before you can play or export.', { selector: '.banner p' })).toBeTruthy();
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
    await click('Play');
    expect(document.activeElement?.id).toBe('osc-1-frequency');
    await choose('sample-rate', '44100');
    expect(box('osc-1-frequency').getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByText('1 field needs fixing before you can play or export.', { selector: '.banner p' })).toBeNull();
  });
});
