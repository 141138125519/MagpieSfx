// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/ui/App';
import { createStore, type Store } from '../src/ui/store';

const player = { play: vi.fn(() => Promise.resolve()), stop: vi.fn() };
let store: Store;

beforeEach(() => {
  store = createStore(player);
  render(<App store={store} />);
});
afterEach(cleanup);

const click = (name: string) => act(() => void fireEvent.click(screen.getByRole('button', { name })));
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
  await act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Use filter' })));
  type('filter-frequency', '5');
  await click('Play');
  expect(document.activeElement?.id).toBe('filter-frequency');
});

it.each([0, 3])('has no axe violations with %d added oscillators and an error', async (added) => {
  for (let i = 0; i < added; i++) await click('Add oscillator');
  if (added) await act(() => void fireEvent.click(screen.getByRole('checkbox', { name: 'Use filter' })));
  if (added) type('filter-q', '50');
  type('noise-gain', '2');
  // Needs a real page layout, which happy-dom does not have.
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join()}`)).toEqual([]);
});
