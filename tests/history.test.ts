import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch } from '../src/core/types';
import type { PlayRequest } from '../src/engine/live';
import type { RenderResult } from '../src/engine/offline';
import { randomisePatch } from '../src/engine/randomise';
import { loadDefaultPreset } from '../src/presets';
import { createHistory, HISTORY_KEY, historyLabel, type HistoryOptions } from '../src/storage/history';
import { createStore } from '../src/ui/store';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => void data.set(k, v)),
  };
}

const patchWith = (frequency: number): Patch => {
  const p = loadDefaultPreset();
  return { ...p, oscillators: [{ ...p.oscillators[0]!, frequency }] };
};

function make(options: Partial<HistoryOptions> = {}) {
  let n = 0;
  let t = Date.UTC(2026, 11, 4, 15, 4, 32);
  return createHistory({
    storage: memoryStorage(),
    newId: () => `h-${++n}`,
    now: () => new Date((t += 1000)),
    ...options,
  });
}

describe('History', () => {
  it('keeps the newest 20, newest first', () => {
    const h = make();
    for (let f = 100; f <= 120; f++) expect(h.add(patchWith(f))).toBe(true);
    expect(h.entries()).toHaveLength(20);
    expect(h.entries()[0]!.patch.oscillators[0]!.frequency).toBe(120);
    expect(h.entries()[19]!.patch.oscillators[0]!.frequency).toBe(101);
  });

  it('skips a sound that is the same as the newest entry', () => {
    const h = make();
    h.add(patchWith(300));
    expect(h.add(patchWith(300))).toBe(false);
    h.add(patchWith(400));
    expect(h.add(patchWith(300))).toBe(true);
    expect(h.entries()).toHaveLength(3);
  });

  it('stores a complete copy, in the shape of spec section 7.1', () => {
    const storage = memoryStorage();
    const h = make({ storage });
    const patch = patchWith(500);
    h.add(patch);
    patch.oscillators[0]!.frequency = 1;
    const stored = JSON.parse(storage.data.get(HISTORY_KEY)!);
    expect(stored).toEqual({
      version: 1,
      entries: [{ id: 'h-1', savedAt: '2026-12-04T15:04:33.000Z', patch: patchWith(500) }],
    });
    expect(Object.keys(stored.entries[0].patch)).toEqual(Object.keys(loadDefaultPreset()));
  });

  it('is read back from the same storage, such as after a reload', () => {
    const storage = memoryStorage();
    make({ storage }).add(patchWith(600));
    const again = make({ storage });
    expect(again.entries()).toHaveLength(1);
    expect(again.take('h-1')).toEqual(patchWith(600));
  });

  it.each([
    ['bad JSON', '{not json'],
    ['the wrong version', JSON.stringify({ version: 2, entries: [] })],
    ['entries that are not a list', JSON.stringify({ version: 1, entries: {} })],
    ['an entry with no patch', JSON.stringify({ version: 1, entries: [{ id: 'x', savedAt: '2026-12-04T10:00:00Z' }] })],
    ['an entry with a bad date', JSON.stringify({ version: 1, entries: [{ id: 'x', savedAt: 'soon', patch: {} }] })],
    ['null', 'null'],
  ])('starts empty, without a message, from %s', (_name, text) => {
    const onUnavailable = vi.fn();
    const h = make({ storage: memoryStorage({ [HISTORY_KEY]: text }), onUnavailable });
    h.start();
    expect(h.entries()).toEqual([]);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('removes an entry that fails its check, without a message', () => {
    const bad = { ...patchWith(700), duration: 99 };
    const storage = memoryStorage({
      [HISTORY_KEY]: JSON.stringify({
        version: 1,
        entries: [
          { id: 'bad', savedAt: '2026-12-04T10:00:00Z', patch: bad },
          { id: 'good', savedAt: '2026-12-04T09:00:00Z', patch: patchWith(800) },
        ],
      }),
    });
    const h = make({ storage });
    expect(h.take('bad')).toBeNull();
    expect(h.entries().map((e) => e.id)).toEqual(['good']);
    expect(JSON.parse(storage.data.get(HISTORY_KEY)!).entries).toHaveLength(1);
    expect(h.take('missing')).toBeNull();
  });

  it('carries on in memory when storage throws, and says so once', () => {
    const onUnavailable = vi.fn();
    const storage = memoryStorage();
    storage.setItem.mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const h = make({ storage, onUnavailable });
    h.add(patchWith(300));
    h.add(patchWith(400));
    expect(h.entries()).toHaveLength(2);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledTimes(1); // Stops trying.
  });

  it('carries on in memory when reading throws', () => {
    const onUnavailable = vi.fn();
    const storage = memoryStorage();
    storage.getItem.mockImplementation(() => {
      throw new Error('denied');
    });
    const h = make({ storage, onUnavailable });
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    h.add(patchWith(300));
    expect(h.entries()).toHaveLength(1);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('reports missing storage once it is started', () => {
    const onUnavailable = vi.fn();
    const h = make({ storage: null, onUnavailable });
    expect(onUnavailable).not.toHaveBeenCalled();
    h.start();
    h.start();
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    h.add(patchWith(300));
    expect(h.entries()).toHaveLength(1);
  });

  it('labels entries with the name and local time to the second (D-40)', () => {
    const at = (h: number, m: number, s: number) => new Date(2026, 11, 4, h, m, s).toISOString();
    expect(historyLabel({ savedAt: at(15, 4, 32), patch: patchWith(1) })).toBe('Default · 15:04:32');
    expect(historyLabel({ savedAt: at(0, 0, 5), patch: patchWith(1) })).toBe('Default · 00:00:05');
    expect(historyLabel({ savedAt: at(9, 7, 0), patch: { ...patchWith(1), name: 'Zap' } })).toBe('Zap · 09:07:00');
  });
});

describe('History in the store', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(storage: ReturnType<typeof memoryStorage> | null = memoryStorage()) {
    const player = { play: vi.fn<(request: PlayRequest, onEnded: () => void) => Promise<void>>(() => Promise.resolve()), stop: vi.fn() };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() =>
      Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }),
    );
    let n = 0;
    const store = createStore(player, render, (onUnavailable) =>
      createHistory({ storage, onUnavailable, newId: () => `h-${++n}` }),
    );
    const ids = () => store.get().history.map((e) => e.id);
    const freqs = () => store.get().history.map((e) => e.patch.oscillators[0]!.frequency);
    return { player, render, store, ids, freqs };
  }

  it('adds the sound when Play starts it, once per sound', () => {
    const { store, freqs } = setup();
    store.togglePlay();
    store.togglePlay(); // Stop.
    store.togglePlay();
    expect(freqs()).toEqual([440]);
    store.togglePlay();
    store.setOscillator(1, { frequency: 500 });
    store.togglePlay();
    expect(freqs()).toEqual([500, 440]);
  });

  it('adds nothing when Play is blocked by an invalid field', () => {
    const { store, ids } = setup();
    store.setFieldError('duration', 'bad');
    store.togglePlay();
    expect(ids()).toEqual([]);
  });

  it('adds the sound on Export', async () => {
    const { store, freqs } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.exportWav().catch(() => null);
    expect(freqs()).toEqual([440]);
  });

  it("doesn't add Auto-play's plays (D-39)", async () => {
    const { player, store, ids } = setup();
    store.setAutoPlay(true);
    for (let f = 300; f < 400; f += 10) {
      store.setOscillator(1, { frequency: f });
      await vi.advanceTimersByTimeAsync(150);
    }
    expect(player.play).toHaveBeenCalledTimes(10);
    expect(ids()).toEqual([]);
  });

  it('saves the sound before Randomise, and loading it brings it back exactly', async () => {
    const { store, ids } = setup();
    store.setOscillator(1, { frequency: 523.3, gain: 0.7 });
    const before = store.get().patch;
    store.randomise(99);
    expect(store.get().patch).toEqual(randomisePatch(before, 99));
    expect(ids()).toEqual(['h-1']);
    expect(store.loadHistory('h-1')).toBe(true);
    expect(store.get().patch).toEqual(before);
    // The random sound was saved before it was replaced.
    expect(store.get().history[0]!.patch).toEqual(randomisePatch(before, 99));
    expect(store.get().announcement.text).toMatch(/^Loaded Default · \d\d:\d\d:\d\d\.$/);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().display?.patch).toEqual(before);
  });

  it('saves the sound before Load Default', () => {
    const { store, freqs } = setup();
    store.setOscillator(1, { frequency: 600 });
    store.loadDefault();
    expect(freqs()).toEqual([600]);
    expect(store.get().patch.oscillators[0]!.frequency).toBe(440);
    expect(store.get().announcement.text).toBe('Loaded the Default preset.');
  });

  it('stops the sound, clears errors and plays only with Auto-play when loading (D-41)', async () => {
    const { player, store } = setup();
    store.setOscillator(1, { frequency: 600 });
    store.togglePlay();
    store.setFieldError('duration', 'bad');
    store.loadHistory('h-1');
    expect(player.stop).toHaveBeenCalled();
    expect(store.get().playing).toBe(false);
    expect(store.get().fieldErrors).toEqual({});
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.play).toHaveBeenCalledTimes(1); // Only the first Play.

    store.setAutoPlay(true);
    store.loadDefault();
    await vi.advanceTimersByTimeAsync(0);
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(player.play.mock.calls[1]![0].patch.oscillators[0]!.frequency).toBe(440);
  });

  it('removes a bad entry quietly when it is loaded', () => {
    const bad = { ...patchWith(700), duration: 99 };
    const storage = memoryStorage({
      [HISTORY_KEY]: JSON.stringify({ version: 1, entries: [{ id: 'bad', savedAt: '2026-12-04T10:00:00Z', patch: bad }] }),
    });
    const { store, ids } = setup(storage);
    const before = store.get().patch;
    const spoken = store.get().announcement;
    expect(ids()).toEqual(['bad']);
    expect(store.loadHistory('bad')).toBe(false);
    expect(ids()).toEqual([]);
    expect(store.get().patch).toBe(before);
    expect(store.get().announcement).toBe(spoken);
    expect(store.get().banners).toEqual([]);
  });

  it('shows W-STORAGE once when storage is missing or full', () => {
    expect(setup(null).store.get().banners.map((b) => b.code)).toEqual(['W-STORAGE']);
    const full = memoryStorage();
    full.setItem.mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const { store, freqs } = setup(full);
    expect(store.get().banners).toEqual([]);
    store.togglePlay();
    store.togglePlay();
    store.setOscillator(1, { frequency: 500 });
    store.togglePlay();
    expect(store.get().banners.map((b) => b.code)).toEqual(['W-STORAGE']);
    expect(freqs()).toEqual([500, 440]);
  });
});
