import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch } from '../src/core/types';
import { validatePatch } from '../src/core/validate';
import type { RenderResult } from '../src/engine/offline';
import * as download from '../src/export/download';
import { loadDefaultPreset } from '../src/presets';
import { nameFromFileName, patchFileName, serialisePatch } from '../src/storage/patchFile';
import { createStore } from '../src/ui/store';

describe('saving a patch', () => {
  it('writes the fields in order, with appVersion, two-space indented', () => {
    const patch: Patch = { ...loadDefaultPreset(), filter: { type: 'lowpass', frequency: 2000, q: 0.707 } };
    const text = serialisePatch(patch, '0.10.0');
    expect(Object.keys(JSON.parse(text))).toEqual([
      'schemaVersion', 'name', 'appVersion', 'seed', 'duration', 'export', 'oscillators', 'noise', 'filter', 'modulation', 'effects',
    ]);
    expect(text.split('\n')[1]).toBe('  "schemaVersion": 1,');
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text).appVersion).toBe('0.10.0');
  });

  it('leaves out a filter that is off, and gives back the same patch when checked', () => {
    const patch = loadDefaultPreset();
    const parsed = JSON.parse(serialisePatch(patch, '0.10.0'));
    expect('filter' in parsed).toBe(false);
    const result = validatePatch(parsed);
    expect(result.ok && result.patch).toEqual(patch);
    expect(result.ok && result.warnings).toEqual([]);
  });

  it.each([
    ['default.wav', 'default.magpiesfx.json'],
    ['Laser 01.wav', 'Laser 01.magpiesfx.json'],
    ['a.WAV', 'a.magpiesfx.json'],
  ])('names the file for %s as %s', (wav, file) => {
    expect(patchFileName(wav)).toBe(file);
  });

  it.each([
    ['Laser 01.wav', 'Laser 01'],
    ['  spaced  .wav', 'spaced'],
    [`${'x'.repeat(70)}.wav`, 'x'.repeat(60)],
    [`${'x'.repeat(59)} y.wav`, 'x'.repeat(59)],
    ['bell\u0085.wav', 'bell-'],
    ['.wav', null],
  ])('takes the name from %j', (wav, name) => {
    expect(nameFromFileName(wav)).toBe(name);
  });

  it('only gives names the validator accepts', () => {
    for (const wav of ['a.wav', `${'é'.repeat(80)}.wav`, ' x .wav', 'tab\there.wav']) {
      const name = nameFromFileName(wav)!;
      const result = validatePatch({ ...loadDefaultPreset(), name });
      expect(result.ok).toBe(true);
    }
  });
});

describe('naming and Save patch in the store', () => {
  const save = vi.spyOn(download, 'downloadBlob');
  beforeEach(() => {
    vi.useFakeTimers();
    save.mockReset().mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  function setup() {
    const player = { play: vi.fn<(patch: Patch, onEnded: () => void) => Promise<void>>(() => Promise.resolve()), stop: vi.fn() };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() =>
      Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0 }),
    );
    return { player, render, store: createStore(player, render) };
  }

  it('keeps the name while the File name is its default', () => {
    const { store } = setup();
    store.setFileName('default.wav');
    store.commitFileName();
    expect(store.get().patch.name).toBe('Default');
  });

  it('names the sound from the File name, without rendering or playing', async () => {
    const { player, render, store } = setup();
    store.setAutoPlay(true);
    store.setFileName('Laser 01');
    store.commitFileName();
    expect(store.get().fileName).toBe('Laser 01.wav');
    expect(store.get().patch.name).toBe('Laser 01');
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).not.toHaveBeenCalled();
    expect(player.play).not.toHaveBeenCalled();
  });

  it('falls back to the current name for a blank box', () => {
    const { store } = setup();
    store.setFileName('Zap');
    store.commitFileName();
    store.setFileName('   ');
    store.commitFileName();
    expect(store.get().fileName).toBe('zap.wav');
    expect(store.get().patch.name).toBe('Zap');
  });

  it('saves the patch, named like the WAV file, and adds it to History', async () => {
    const { store } = setup();
    store.setFileName('Laser 01'); // Not yet committed: Save commits it.
    expect(store.savePatch()).toBeNull();
    const [blob, fileName] = save.mock.calls[0]!;
    expect(fileName).toBe('Laser 01.magpiesfx.json');
    expect(blob.type).toBe('application/json');
    const saved = JSON.parse(await blob.text());
    expect(saved).toMatchObject({ schemaVersion: 1, name: 'Laser 01', appVersion: __APP_VERSION__ });
    expect(store.get().history[0]!.patch.name).toBe('Laser 01');
    expect(store.get().banners[0]).toMatchObject({ code: 'I-PATCH-SAVED', message: 'Saved Laser 01.magpiesfx.json.' });
    vi.advanceTimersByTime(6000);
    expect(store.get().banners).toEqual([]);
  });

  it('refuses to save while a field is invalid', () => {
    const { store } = setup();
    store.setFieldError('duration', 'bad');
    expect(store.savePatch()).toBe('duration');
    expect(save).not.toHaveBeenCalled();
    expect(store.get().history).toEqual([]);
    expect(store.get().announcement).toMatchObject({ text: 'Fix the highlighted fields first.', urgent: true });
  });

  it('offers Save patch on an unexpected error', () => {
    const { store } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store.reportUnexpected(new Error('boom'));
    const b = store.get().banners[0]!;
    expect(b.message).toBe('Something went wrong. Your current sound is still here. Save a patch file to be safe, then reload the page.');
    expect(b.actions!.map((a) => a.label)).toEqual(['Save patch', 'Reload page']);
    b.actions![0]!.run();
    expect(save.mock.calls[0]![1]).toBe('default.magpiesfx.json');
  });

  it('names a History entry by the sound name', () => {
    const { store } = setup();
    store.setFileName('Coin');
    store.commitFileName();
    store.togglePlay();
    expect(store.get().history[0]!.patch.name).toBe('Coin');
    store.loadDefault();
    expect(store.get().fileName).toBe('default.wav');
    store.loadHistory(store.get().history[0]!.id);
    expect(store.get().patch.name).toBe('Coin');
    expect(store.get().fileName).toBe('coin.wav');
  });
});
