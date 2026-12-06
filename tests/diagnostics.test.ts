import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patch } from '../src/core/types';
import {
  EMPTY_DIAGNOSTICS,
  formatMs,
  RECENT_LIMIT,
  snapshot,
  withExport,
  withLiveContext,
  withPlay,
  withRender,
} from '../src/diagnostics/diagnostics';
import { LivePlayer, type PlayRequest } from '../src/engine/live';
import { renderOffline, type RenderResult } from '../src/engine/offline';
import { loadDefaultPreset } from '../src/presets';
import { createStore } from '../src/ui/store';

vi.mock('../src/export/download', () => ({ downloadBlob: vi.fn() }));
vi.mock('../src/engine/offline', async (importActual) => ({
  ...(await importActual<typeof import('../src/engine/offline')>()),
  renderOffline: vi.fn(),
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TIMES = { buildMs: 2, renderMs: 20, audioSeconds: 1 };

describe('the diagnostics record', () => {
  it('keeps the last 10 timings, newest first, labelled by kind (D-50)', () => {
    let d = EMPTY_DIAGNOSTICS;
    for (let i = 1; i <= 12; i++) d = withRender(d, 'waveform', { ...TIMES, renderMs: i });
    d = withRender(d, 'play', TIMES);
    d = withPlay(d, 45.25, true);
    expect(d.recent).toHaveLength(RECENT_LIMIT);
    expect(d.recent.slice(0, 3)).toEqual([
      { name: 'play start', ms: 45.25 },
      { name: 'play render', ms: 20 },
      { name: 'waveform render', ms: 12 },
    ]);
    expect(d.recent.at(-1)).toEqual({ name: 'waveform render', ms: 5 });
    expect(EMPTY_DIAGNOSTICS.recent).toEqual([]); // Never changed in place.
  });

  it('works out the real-time ratio, or null for a render that took no measurable time', () => {
    expect(withRender(EMPTY_DIAGNOSTICS, 'export', TIMES).lastRender).toEqual({ kind: 'export', ...TIMES, realtimeRatio: 50 });
    expect(withRender(EMPTY_DIAGNOSTICS, 'export', { ...TIMES, renderMs: 0 }).lastRender?.realtimeRatio).toBeNull();
  });

  it('gives latencies in ms, or null and "n/a" where the browser has none', () => {
    const d = withLiveContext(EMPTY_DIAGNOSTICS, { sampleRate: 48000, baseLatency: 0.01, outputLatency: undefined });
    expect(d.liveContext).toEqual({ sampleRate: 48000, baseLatencyMs: 10, outputLatencyMs: null });
    expect(formatMs(d.liveContext!.outputLatencyMs)).toBe('n/a');
    expect(formatMs(18.44)).toBe('18.4 ms');
  });

  it('makes JSON in the section 10 shape, with D-49 lastPlay and null for anything missing', () => {
    expect(snapshot(EMPTY_DIAGNOSTICS, 'MagpieSfx 1.0.0', 'UA')).toEqual({
      app: 'MagpieSfx 1.0.0',
      userAgent: 'UA',
      liveContext: null,
      lastRender: null,
      lastExport: null,
      lastPlay: null,
      recent: [],
    });
    let d = withRender(EMPTY_DIAGNOSTICS, 'export', { buildMs: 1.23456, renderMs: 3, audioSeconds: 0.5 });
    d = withExport(d, { renderMs: 3, encodeMs: 0.98765, bytes: 2048, sampleRate: 22050, bitDepth: 8 });
    d = withPlay(d, 40, false);
    d = withLiveContext(d, { sampleRate: 44100, baseLatency: 0.005, outputLatency: 0.02 });
    const json = snapshot(d, 'a', 'b');
    expect(Object.keys(json)).toEqual(['app', 'userAgent', 'liveContext', 'lastRender', 'lastExport', 'lastPlay', 'recent']);
    expect(json.lastRender).toEqual({ kind: 'export', buildMs: 1.23, renderMs: 3, audioSeconds: 0.5, realtimeRatio: 166.67 });
    expect(json.lastExport).toEqual({ renderMs: 3, encodeMs: 0.99, fileKB: 2, sampleRate: 22050, bitDepth: 8 });
    expect(json.lastPlay).toEqual({ delayMs: 40, reused: false });
    expect(json.liveContext).toEqual({ sampleRate: 44100, baseLatencyMs: 5, outputLatencyMs: 20 });
    expect(json.recent).toEqual([
      { name: 'play start', ms: 40 },
      { name: 'export render', ms: 3 },
    ]);
  });
});

describe('the engine', () => {
  it('times building the graph apart from startRendering (spec section 10)', async () => {
    const actual = await vi.importActual<typeof import('../src/engine/offline')>('../src/engine/offline');
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const node = () => ({
      connect: vi.fn((n: unknown) => n),
      start: vi.fn(),
      stop: vi.fn(),
      frequency: { value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
      detune: { value: 0, setValueAtTime: vi.fn() },
      gain: { value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() },
      Q: { value: 0 },
    });
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        sampleRate: number;
        destination = node();
        constructor(_channels: number, frames: number, sampleRate: number) {
          this.sampleRate = sampleRate;
          now += 3; // Building takes 3 ms.
          this.frames = frames;
        }
        frames: number;
        createGain = node;
        createOscillator = node;
        createBiquadFilter = node;
        createBufferSource = node;
        createBuffer = (_c: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
        startRendering = () => {
          now += 17; // Rendering takes 17 ms.
          return Promise.resolve({ getChannelData: () => new Float32Array(this.frames) });
        };
      },
    );
    const patch: Patch = { ...loadDefaultPreset(), effects: [], modulation: [] };
    const result = await actual.renderOffline(patch);
    expect(result).toMatchObject({ buildMs: 3, renderMs: 17, audioSeconds: patch.duration });
  });

  it('gives the audio device details once Play has started audio, with missing latencies left out', async () => {
    const player = new LivePlayer();
    expect(player.info()).toBeNull();
    const node = () => Object.assign(new EventTarget(), { connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), buffer: null });
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running';
        sampleRate = 48000;
        baseLatency = 0.01;
        currentTime = 0;
        destination = {};
        createBuffer = () => ({ copyToChannel: vi.fn() });
        createBufferSource = node;
        createGain = node;
      },
    );
    const sound = Promise.resolve({ samples: new Float32Array(4), sampleRate: 44100 });
    await expect(player.play({ patch: loadDefaultPreset(), sound }, () => {})).resolves.toBe(true);
    expect(player.info()).toEqual({ sampleRate: 48000, baseLatency: 0.01, outputLatency: undefined });
  });
});

describe('the store records', () => {
  const SAMPLES = new Float32Array([0, 0.5, -0.5, 0]);
  const result = (renderMs: number): RenderResult => ({ samples: SAMPLES, peak: 0.5, renderMs, buildMs: 1, audioSeconds: 0.5 });

  function setup() {
    const player = {
      play: vi.fn<(request: PlayRequest, onEnded: () => void) => Promise<boolean>>(async (request) => {
        await request.sound;
        return true;
      }),
      stop: vi.fn(),
      info: vi.fn(() => ({ sampleRate: 48000, baseLatency: 0.005, outputLatency: undefined })),
    };
    const render = vi.fn<(patch: Patch) => Promise<RenderResult>>(() => Promise.resolve(result(12)));
    return { player, render, store: createStore(player, render) };
  }

  it('a background render as "waveform"', async () => {
    const { store } = setup();
    expect(store.get().diagnostics.lastRender).toBeNull();
    await store.refresh();
    expect(store.get().diagnostics.lastRender).toMatchObject({ kind: 'waveform', renderMs: 12, realtimeRatio: 500 / 12 });
    expect(store.get().diagnostics.recent).toEqual([{ name: 'waveform render', ms: 12 }]);
  });

  it("Play's start delay, with the waveform's render reused, and the audio device (D-49)", async () => {
    const { store } = setup();
    await store.refresh();
    expect(store.get().diagnostics.liveContext).toBeNull();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 5));
    store.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    const d = store.get().diagnostics;
    // 5 ms between the two readings, plus the 30 ms the player schedules ahead.
    expect(d.lastPlay).toEqual({ delayMs: 35, reused: true });
    expect(d.recent.map((t) => t.name)).toEqual(['play start', 'waveform render']);
    expect(d.liveContext).toEqual({ sampleRate: 48000, baseLatencyMs: 5, outputLatencyMs: null });
  });

  it('a "play" render, not reused, when Play has to render first', async () => {
    const { render, store } = setup();
    render.mockResolvedValueOnce(result(30));
    store.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    const d = store.get().diagnostics;
    expect(d.lastPlay?.reused).toBe(false);
    expect(d.recent).toEqual([
      { name: 'play start', ms: expect.any(Number) },
      { name: 'play render', ms: 30 },
    ]);
  });

  it('no start delay when Play is stopped before the sound is scheduled, or fails', async () => {
    const { player, render, store } = setup();
    player.play.mockResolvedValueOnce(false);
    store.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().diagnostics.lastPlay).toBeNull();
    render.mockRejectedValueOnce(new Error('no render'));
    player.play.mockImplementationOnce(async (request) => {
      await request.sound;
      return true;
    });
    store.setOscillator(1, { frequency: 300 });
    store.togglePlay();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().diagnostics.lastPlay).toBeNull();
  });

  it('nothing when Play or Export is blocked by a field that needs fixing', async () => {
    const { render, store } = setup();
    store.setFieldError('osc-1-frequency', 'Typed message');
    store.togglePlay();
    await store.exportWav();
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).not.toHaveBeenCalled();
    expect(vi.mocked(renderOffline)).not.toHaveBeenCalled();
    expect(store.get().diagnostics).toMatchObject({ lastRender: null, lastExport: null, lastPlay: null, recent: [] });
  });

  it("an export's render, encode time and file size", async () => {
    vi.mocked(renderOffline).mockResolvedValueOnce(result(8));
    const { store } = setup();
    store.setExport({ sampleRate: 22050, bitDepth: 24 });
    await store.exportWav();
    const d = store.get().diagnostics;
    expect(d.lastRender).toMatchObject({ kind: 'export', renderMs: 8 });
    expect(d.lastExport).toEqual({ renderMs: 8, encodeMs: expect.any(Number), fileKB: (68 + 4 * 3) / 1024, sampleRate: 22050, bitDepth: 24 });
    expect(d.recent[0]).toEqual({ name: 'export render', ms: 8 });
  });

  it('JSON with the app version and browser', () => {
    const { store } = setup();
    const json = JSON.parse(store.diagnosticsJson());
    expect(json.app).toBe(`MagpieSfx ${__APP_VERSION__}`);
    expect(json.userAgent).toBe(navigator.userAgent);
  });
});
