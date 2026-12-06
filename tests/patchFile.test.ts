import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as migrate from '../src/core/migrate';
import { MigrateError, migratePatch } from '../src/core/migrate';
import type { Patch } from '../src/core/types';
import { validatePatch } from '../src/core/validate';
import type { PlayRequest } from '../src/engine/live';
import type { RenderResult } from '../src/engine/offline';
import { BANNER_SEVERITY, type BannerCode } from '../src/errors/appError';
import { banner, issueMessage, problemsTitle } from '../src/errors/messages';
import * as download from '../src/export/download';
import { loadDefaultPreset } from '../src/presets';
import defaultPresetFile from '../src/presets/default.magpiesfx.json';
import { nameFromFileName, PATCH_FILE_MAX_BYTES, patchFileName, readPatchFile, serialisePatch } from '../src/storage/patchFile';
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
    const player = { play: vi.fn<(request: PlayRequest, onEnded: () => void) => Promise<void>>(() => Promise.resolve()), stop: vi.fn() };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() =>
      Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }),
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

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.magpiesfx.json`, import.meta.url), 'utf8');
const fileOf = (text: string, name = 'test.magpiesfx.json') => new File([text], name, { type: 'application/json' });

describe('migratePatch', () => {
  it('passes format 1 through unchanged', () => {
    const raw = JSON.parse(fixture('11.1-minimal'));
    expect(migratePatch(raw)).toBe(raw);
  });

  it.each([[undefined], [0], [-1], [1.5], ['1'], [2]])('leaves version %j for the validator or the version check', (schemaVersion) => {
    const raw = { schemaVersion, duration: 1 };
    expect(migratePatch(raw)).toBe(raw);
  });

  it('upgrades an older format one step at a time', () => {
    const steps = {
      1: (r: Record<string, unknown>) => ({ ...r, steps: ['1→2'] }),
      2: (r: Record<string, unknown>) => ({ ...r, steps: [...(r.steps as string[]), '2→3'] }),
    };
    expect(migratePatch({ schemaVersion: 1, name: 'Old' }, steps, 3)).toEqual({ schemaVersion: 3, name: 'Old', steps: ['1→2', '2→3'] });
  });

  it('throws MigrateError when a step is missing or fails', () => {
    expect(() => migratePatch({ schemaVersion: 1 }, {}, 2)).toThrow(MigrateError);
    const failing = {
      1: () => {
        throw new Error('bad');
      },
    };
    expect(() => migratePatch({ schemaVersion: 1 }, failing, 2)).toThrow(/format 1 to format 2 failed/);
  });
});

describe('readPatchFile', () => {
  it.each(['11.1-minimal', '11.3-laser-zap', '11.4-explosion', '11.5-retro-blip'])('loads example %s', async (name) => {
    const result = await readPatchFile(fileOf(fixture(name)));
    expect(result).toMatchObject({ ok: true, ignored: [] });
  });

  it('loads the Default preset file (11.2) as the Default preset', async () => {
    const result = await readPatchFile(fileOf(JSON.stringify(defaultPresetFile)));
    expect(result.ok && result.patch).toEqual(loadDefaultPreset());
  });

  it('accepts exactly 256 KB and refuses one byte more', async () => {
    const text = fixture('11.1-minimal');
    const padded = text + ' '.repeat(PATCH_FILE_MAX_BYTES - new TextEncoder().encode(text).length);
    expect(fileOf(padded).size).toBe(PATCH_FILE_MAX_BYTES);
    expect((await readPatchFile(fileOf(padded))).ok).toBe(true);
    const text2 = vi.fn();
    expect(await readPatchFile({ size: PATCH_FILE_MAX_BYTES + 1, text: text2 })).toEqual({ ok: false, code: 'E-FILE-TOO-LARGE' });
    expect(text2).not.toHaveBeenCalled(); // Not even read.
  });

  it('reports a file that cannot be read', async () => {
    const error = new DOMException('gone', 'NotReadableError');
    expect(await readPatchFile({ size: 10, text: () => Promise.reject(error) })).toEqual({ ok: false, code: 'E-FILE-READ', error });
  });

  it.each(['', '{"schemaVersion": 1,', 'not json'])('reports %j as not JSON', async (text) => {
    expect(await readPatchFile(fileOf(text))).toMatchObject({ ok: false, code: 'E-PATCH-INVALID-JSON' });
  });

  it('reports a newer format before anything else (11.7)', async () => {
    expect(await readPatchFile(fileOf(fixture('11.7-from-the-future')))).toEqual({ ok: false, code: 'E-PATCH-VERSION-NEWER', version: 2 });
    const broken = { ...JSON.parse(fixture('11.6-broken')), schemaVersion: 3 };
    expect(await readPatchFile(fileOf(JSON.stringify(broken)))).toMatchObject({ code: 'E-PATCH-VERSION-NEWER', version: 3 });
  });

  it('reports a failed upgrade', async () => {
    const spy = vi.spyOn(migrate, 'migratePatch').mockImplementation(() => {
      throw new MigrateError('no');
    });
    expect(await readPatchFile(fileOf(fixture('11.1-minimal')))).toMatchObject({ ok: false, code: 'E-PATCH-MIGRATE' });
    spy.mockRestore();
  });

  it('lists the ignored fields, and still loads', async () => {
    const raw = { ...JSON.parse(fixture('11.1-minimal')), colour: 'red' };
    raw.oscillators[0].phase = 0.5;
    const result = await readPatchFile(fileOf(JSON.stringify(raw)));
    expect(result).toMatchObject({ ok: true, ignored: ['$.colour', '$.oscillators[0].phase'] });
    expect(result.ok && 'colour' in result.patch).toBe(false);
  });

  it('gives exactly the 10 problems of example 11.6, in the words of the spec', async () => {
    const result = await readPatchFile(fileOf(fixture('11.6-broken')));
    if (result.ok || result.code !== 'E-PATCH-INVALID') throw new Error('expected E-PATCH-INVALID');
    expect(problemsTitle(result.issues.length)).toBe("This patch file can't be loaded (10 problems)");
    expect(result.issues.map((i) => [i.path, issueMessage(i, result.raw)])).toEqual([
      ['$.duration', 'Duration must be between 0.01 and 5 seconds (found 7).'],
      ['$.export.sampleRate', 'Sample rate must be 8000, 11025, 22050, 44100, 48000 or 96000 Hz (found 44000).'],
      ['$.export.bitDepth', 'Bit depth must be 8, 16, 24 or 32 (found 12).'],
      ['$.oscillators[0].waveform', 'Waveform must be sine, square, sawtooth or triangle (found "saw").'],
      ['$.oscillators[0].frequency', 'Frequency must be between 20 and 20000 Hz (found 5).'],
      ['$.oscillators[0].gain', 'Gain must be between 0 and 1 (found 2).'],
      ['$.modulation[0].target', "Filter cutoff can't be modulated because this sound has no filter."],
      ['$.modulation[1].target', "Target oscillators.3.frequency doesn't exist: this sound has 1 oscillator."],
      ['$.modulation[1].rate', 'LFO rate must be between 0.1 and 50 Hz (found 100).'],
      ['$.effects[0].type', 'Effect type must be distortion, delay or reverb (found "chorus").'],
    ]);
  });
});

describe('problem messages (spec section 9.5)', () => {
  const messages = (raw: unknown) => {
    const result = validatePatch(raw);
    if (result.ok) throw new Error('expected problems');
    return result.issues.map((i) => issueMessage(i, raw));
  };
  const minimal = () => JSON.parse(fixture('11.1-minimal'));

  it('covers missing fields, wrong types and the whole file', () => {
    expect(messages({ schemaVersion: 1 })).toEqual(['Duration is required.', 'Export settings is required.', 'Oscillators is required.']);
    expect(messages({ ...minimal(), duration: '1', seed: 1.5, oscillators: 'sine' })).toEqual([
      'Seed must be a whole number.',
      'Duration must be a number.',
      'Oscillators must be a list.',
    ]);
    expect(messages([])).toEqual(['The file must hold a patch: a JSON object with its settings inside.']);
    expect(messages({ ...minimal(), schemaVersion: 0 })).toEqual(['Schema version must be 1.']);
    expect(messages({ ...minimal(), name: ' ' })).toEqual(['Name must be 1 to 60 characters long, with no control characters.']);
    expect(messages({ ...minimal(), oscillators: [{ waveform: 'sine' }, 5] })).toEqual(['Frequency is required.', 'Oscillator 2 must be a group of settings.']);
  });

  it('counts with singular and plural forms', () => {
    const osc = { waveform: 'sine', frequency: 440 };
    expect(messages({ ...minimal(), oscillators: [] })).toEqual(['A patch needs at least 1 oscillator.']);
    expect(messages({ ...minimal(), oscillators: Array(5).fill(osc) })).toEqual(['A patch can have at most 4 oscillators (found 5).']);
    const lfo = { source: 'lfo', target: 'oscillators.2.gain', rate: 1, depth: 1 };
    expect(messages({ ...minimal(), oscillators: [osc, osc], modulation: [lfo] })).toEqual([
      "Target oscillators.2.gain doesn't exist: this sound has 2 oscillators.",
    ]);
    expect(messages({ ...minimal(), effects: Array(7).fill({ type: 'reverb', decay: 1, mix: 0.5 }) })).toEqual([
      'A patch can have at most 6 effects (found 7).',
    ]);
  });

  it('names modulator and effect fields, leaving out the unit where there is none', () => {
    const env = { source: 'envelope', target: 'master.gain', attack: 0, decay: 0.1, sustain: 2, release: 0 };
    expect(
      messages({
        ...minimal(),
        modulation: [
          { source: 'lfo', target: 'noise.gain', rate: 1, depth: 3, waveform: 'saw' },
          env,
          { ...env, sustain: 1, depth: 2 },
          { source: 'envelope', target: 'oscillators.0.frequency', attack: 0, decay: 0, sustain: 0, release: 0, depth: 11 },
          { source: 'ring', target: 'master.gain' },
          { source: 'lfo', target: 'volume', rate: 1, depth: 1 },
        ],
        effects: [{ type: 'delay', time: 0.01, feedback: 1, mix: 0.5 }],
      }),
    ).toEqual([
      'LFO waveform must be sine, square, sawtooth or triangle (found "saw").',
      'LFO depth must be between 0 and 1 (found 3).',
      'Sustain must be between 0 and 1 (found 2).',
      'Master volume already has an envelope. Each setting can have one.',
      'Depth must be 1 for master volume (found 2).',
      'Envelope depth must be between 0 and 10 (found 11).',
      'Modulation source must be lfo or envelope (found "ring").',
      'Target must be master.gain, oscillators.N.frequency, oscillators.N.gain, noise.gain or filter.frequency (found "volume").',
      'Delay time must be between 0.02 and 1 seconds (found 0.01).',
      'Delay feedback must be between 0 and 0.95 (found 1).',
    ]);
  });

  it('explains frequencies above half the sample rate, and envelopes longer than the sound', () => {
    const env = { source: 'envelope', target: 'master.gain', attack: 0.5, decay: 0.5, sustain: 0, release: 0.5 };
    expect(
      messages({ ...minimal(), export: { sampleRate: 8000, bitDepth: 16 }, filter: { type: 'lowpass', frequency: 5000 }, modulation: [env] }),
    ).toEqual([
      'At 8000 Hz, cutoff must be below 4000 Hz. Lower this value or choose a higher sample rate.',
      'Attack, decay and release add up to 1.5 s, which is longer than the sound (1 s). Shorten them or lengthen the sound.',
    ]);
  });

  it('has a message and severity for every banner, and lists at most 5 ignored settings', () => {
    for (const code of Object.keys(BANNER_SEVERITY) as BannerCode[]) {
      const b = banner(code, { overDb: 1, fileName: 'a', bytes: 1, sampleRate: 1, bitDepth: 8, count: 1, label: 'x', version: 2, paths: ['$.a'], name: 'n' } as never);
      expect(b.title.length).toBeGreaterThan(0);
      expect(b.message).toMatch(/\.$/);
      expect(b.severity).toBe(BANNER_SEVERITY[code]);
    }
    const paths = ['$.a', '$.b', '$.c', '$.d', '$.e', '$.f', '$.g'];
    expect(banner('W-PATCH-UNKNOWN-FIELDS', { paths }).message).toBe(
      "Loaded the patch, but ignored settings this version doesn't know: a, b, c, d, e and 2 more.",
    );
    expect(banner('E-PATCH-VERSION-NEWER', { version: 2 }).message).toBe(
      'This patch was saved by a newer version of MagpieSfx (format 2). This version understands format 1. Reload the page to get the latest version.',
    );
    expect(problemsTitle(1)).toBe("This patch file can't be loaded (1 problem)");
  });
});

describe('Load patch in the store', () => {
  const save = vi.spyOn(download, 'downloadBlob');
  beforeEach(() => {
    vi.useFakeTimers();
    save.mockReset().mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  function setup() {
    const player = { play: vi.fn<(request: PlayRequest, onEnded: () => void) => Promise<void>>(() => Promise.resolve()), stop: vi.fn() };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() =>
      Promise.resolve({ samples: new Float32Array(10), peak: 0.5, renderMs: 0, buildMs: 0, audioSeconds: 0 }),
    );
    return { player, render, choose: vi.fn(), store: createStore(player, render) };
  }

  it('loads a file like the other loads, after adding the current sound to History (D-45)', async () => {
    const { player, render, choose, store } = setup();
    store.setOscillator(1, { frequency: 600 });
    store.setFieldError('duration', 'bad');
    expect(await store.loadPatchFile(fileOf(fixture('11.3-laser-zap')), choose)).toBe(true);
    const s = store.get();
    expect(s.patch.name).toBe('Laser zap');
    expect(s.patch.filter).toEqual({ type: 'lowpass', frequency: 6000, q: 4 });
    expect(s.fileName).toBe('laser-zap.wav');
    expect(s.fieldErrors).toEqual({});
    expect(s.history.map((e) => e.patch.oscillators[0]!.frequency)).toEqual([600]);
    expect(s.banners.map((b) => b.code)).toEqual(['I-PATCH-LOADED']);
    expect(s.banners[0]!.message).toBe('Loaded Laser zap.');
    expect(s.announcement).toMatchObject({ text: 'Loaded Laser zap.', urgent: false });
    expect(player.stop).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(render).toHaveBeenCalledWith(s.patch);
    expect(player.play).not.toHaveBeenCalled(); // Only with Auto-play.
    vi.advanceTimersByTime(6000);
    expect(store.get().banners).toEqual([]);
  });

  it('plays a loaded file with Auto-play, and speaks the ignored settings with the confirmation', async () => {
    const { player, choose, store } = setup();
    store.setAutoPlay(true);
    await vi.advanceTimersByTimeAsync(0);
    player.play.mockClear();
    const raw = { ...JSON.parse(fixture('11.5-retro-blip')), colour: 'red' };
    await store.loadPatchFile(fileOf(JSON.stringify(raw)), choose);
    expect(store.get().banners.map((b) => b.code)).toEqual(['I-PATCH-LOADED', 'W-PATCH-UNKNOWN-FIELDS']);
    expect(store.get().announcement.text).toBe(
      "Loaded Retro blip. warning: Loaded the patch, but ignored settings this version doesn't know: colour.",
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(player.play.mock.calls[0]![0].patch.name).toBe('Retro blip');
  });

  it('gives back the same sound and name after Save patch and Load patch', async () => {
    const { choose, store } = setup();
    await store.loadPatchFile(fileOf(fixture('11.4-explosion')), choose);
    store.setFileName('Big bang');
    store.savePatch();
    const saved = store.get().patch;
    const [blob, fileName] = save.mock.calls[0]!;
    store.loadDefault();
    await store.loadPatchFile(new File([blob], fileName), choose);
    expect(store.get().patch).toEqual(saved);
    expect(store.get().patch.name).toBe('Big bang');
    expect(store.get().fileName).toBe('big-bang.wav');
  });

  it.each([
    ['too large', fileOf(' '.repeat(PATCH_FILE_MAX_BYTES + 1)), 'E-FILE-TOO-LARGE', ['Choose another file']],
    ['not JSON', fileOf('{oops'), 'E-PATCH-INVALID-JSON', ['Choose another file']],
    ['newer', fileOf(fixture('11.7-from-the-future')), 'E-PATCH-VERSION-NEWER', ['Reload page']],
  ])('leaves the sound and History alone when the file is %s', async (_name, file, code, actions) => {
    const { choose, store } = setup();
    const before = store.get().patch;
    expect(await store.loadPatchFile(file, choose)).toBe(false);
    expect(store.get().patch).toBe(before);
    expect(store.get().history).toEqual([]);
    const b = store.get().banners[0]!;
    expect(b.code).toBe(code);
    expect(b.actions!.map((a) => a.label)).toEqual(actions);
    expect(store.get().announcement.urgent).toBe(true);
    if (actions[0] === 'Choose another file') {
      b.actions![0]!.run();
      expect(choose).toHaveBeenCalledTimes(1);
    }
  });

  it('shows the parser message under Technical details', async () => {
    const { choose, store } = setup();
    await store.loadPatchFile(fileOf('{oops'), choose);
    expect(store.get().banners[0]!.details![0]).toMatch(/^SyntaxError: /);
  });

  it('reads the same file again on Retry', async () => {
    const { choose, store } = setup();
    const text = vi.fn().mockRejectedValueOnce(new Error('locked')).mockResolvedValueOnce(fixture('11.5-retro-blip'));
    const file = { size: 100, text } as unknown as File;
    await store.loadPatchFile(file, choose);
    const b = store.get().banners[0]!;
    expect(b).toMatchObject({ code: 'E-FILE-READ', details: ['Error: locked'] });
    b.actions![0]!.run();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().patch.name).toBe('Retro blip');
    expect(store.get().banners.map((b) => b.code)).toEqual(['I-PATCH-LOADED']);
  });

  it('lists every problem in the dialog, and clears old file banners on the next load', async () => {
    const { choose, store } = setup();
    await store.loadPatchFile(fileOf('{oops'), choose);
    const before = store.get().patch;
    await store.loadPatchFile(fileOf(fixture('11.6-broken')), choose);
    expect(store.get().banners).toEqual([]);
    expect(store.get().patch).toBe(before);
    const { problems } = store.get();
    expect(problems!.title).toBe("This patch file can't be loaded (10 problems)");
    expect(problems!.items[3]).toEqual({
      path: '$.oscillators[0].waveform',
      message: 'Waveform must be sine, square, sawtooth or triangle (found "saw").',
    });
    store.closeProblems();
    expect(store.get().problems).toBeNull();
  });
});
