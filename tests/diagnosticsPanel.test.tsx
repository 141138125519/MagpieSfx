// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/ui/App';
import { COPIED, COPY_FAILED } from '../src/ui/components/DiagnosticsPanel';
import { createStore, type Store } from '../src/ui/store';

const player = {
  play: vi.fn(() => Promise.resolve(true)),
  stop: vi.fn(),
  info: vi.fn(() => ({ sampleRate: 48000, baseLatency: 0.0123, outputLatency: undefined })),
};
const fakeRender = vi.fn(() =>
  Promise.resolve({ samples: new Float32Array(22050), peak: 0.5, renderMs: 18.44, buildMs: 2.06, audioSeconds: 0.5 }),
);
let store: Store;
const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  store = createStore(player, fakeRender);
  render(<App store={store} />);
});
afterEach(cleanup);

const panel = () => document.getElementById('diagnostics') as HTMLDetailsElement;
const row = (name: string) => within(panel()).getByRole('rowheader', { name }).nextElementSibling?.textContent;
const status = () => document.querySelector('[role="status"]')?.textContent;

it('is closed at first, and comes after Export at the end of the page', () => {
  expect(panel().open).toBe(false);
  expect(panel().querySelector('summary h2')?.textContent).toBe('Diagnostics');
  const exportSection = document.getElementById('export-heading')!.closest('section')!;
  expect(exportSection.nextElementSibling).toBe(panel());
  expect(panel().closest('main')).toBeTruthy();
  expect(panel().querySelector('[role="status"], [role="alert"], [aria-live]')).toBeNull();
});

it('says nothing has happened yet, and that audio starts with Play', () => {
  expect(row('Last render')).toBe('None yet');
  expect(row('Audio device sample rate')).toBe('Not started yet: press Play');
  expect(row('Output latency')).toBe('Not started yet: press Play');
  expect(within(panel()).getByText('None yet', { selector: 'p' })).toBeTruthy();
});

it('shows the last render, Play and the audio device, with one decimal place', async () => {
  await act(() => store.refresh());
  await act(async () => {
    store.togglePlay();
    await Promise.resolve();
  });
  expect(row('Last render')).toBe('18.4 ms (waveform)');
  expect(row('Graph build')).toBe('2.1 ms');
  expect(row('Audio length')).toBe('0.500 s');
  expect(row('Real-time ratio')).toBe('27.1× real time');
  expect(row('Play start delay')).toMatch(/^\d+\.\d ms \(waveform render reused\)$/);
  expect(row('Audio device sample rate')).toBe('48000 Hz');
  expect(row('Base latency')).toBe('12.3 ms');
  expect(row('Output latency')).toBe('n/a');
  const items = within(panel()).getAllByRole('listitem').map((li) => li.textContent);
  expect(items[0]).toMatch(/^play start \d+\.\d ms$/);
  expect(items[1]).toBe('waveform render 18.4 ms');
});

it('copies the JSON and says so', async () => {
  await act(() => store.refresh());
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy as JSON' })));
  expect(writeText).toHaveBeenCalledWith(store.diagnosticsJson());
  expect(JSON.parse(writeText.mock.calls[0]![0]).lastRender.kind).toBe('waveform');
  expect(status()).toBe(COPIED);
  expect(screen.queryByLabelText('Diagnostics as JSON')).toBeNull();
});

it('shows the JSON selected in a box when the browser refuses to copy, and has no axe violations', async () => {
  writeText.mockRejectedValue(new Error('denied'));
  panel().open = true;
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy as JSON' })));
  const box = screen.getByLabelText('Diagnostics as JSON') as HTMLTextAreaElement;
  expect(box.value).toBe(store.diagnosticsJson());
  expect(box.readOnly).toBe(true);
  expect(document.activeElement).toBe(box);
  expect(status()).toBe(COPY_FAILED);
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations).toEqual([]);
});
