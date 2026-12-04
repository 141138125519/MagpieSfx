import { useEffect, useRef } from 'preact/hooks';
import { columns, readoutText, waveformLabel } from '../../engine/columns';
import type { Display } from '../store';

/** The canvas shows -1.25 to +1.25, so anything over full scale is visible (D-33). */
const SCALE = 1.25;
const STALE_TEXT = 'Waveform out of date: fix the highlighted fields';

interface Props {
  display: Display | null;
  /** A field is invalid, so the waveform shows an older sound. */
  stale: boolean;
}

/** Colours come from hidden elements, so light, dark and forced-colours modes all work. */
function colour(host: HTMLElement, name: string) {
  const el = host.querySelector<HTMLElement>(`.wave-${name}`);
  return el ? getComputedStyle(el).color : '#000';
}

function draw(canvas: HTMLCanvasElement, display: Display | null) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  ctx.clearRect(0, 0, width, height);

  const host = canvas.parentElement!;
  const mid = height / 2;
  const y = (v: number) => mid - (v / SCALE) * mid;

  // Centre line and dashed full-scale lines.
  ctx.strokeStyle = colour(host, 'guide');
  ctx.lineWidth = ratio;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(width, mid);
  ctx.stroke();
  ctx.setLineDash([4 * ratio, 4 * ratio]);
  ctx.beginPath();
  for (const level of [1, -1]) {
    ctx.moveTo(0, y(level));
    ctx.lineTo(width, y(level));
  }
  ctx.stroke();
  ctx.setLineDash([]);

  if (!display) return;
  const { min, max } = columns(display.samples, width);

  ctx.fillStyle = colour(host, 'line');
  for (let x = 0; x < width; x++) {
    const top = y(Math.min(max[x]!, SCALE));
    const bottom = y(Math.max(min[x]!, -SCALE));
    ctx.fillRect(x, top, 1, Math.max(ratio, bottom - top));
  }

  // Anything over full scale is drawn again in the clip colour, then hatched,
  // so it doesn't rely on colour alone (spec section 8.4).
  const clipped = new Path2D();
  let any = false;
  for (let x = 0; x < width; x++) {
    if (max[x]! > 1) {
      clipped.rect(x, y(Math.min(max[x]!, SCALE)), 1, y(1) - y(Math.min(max[x]!, SCALE)));
      any = true;
    }
    if (min[x]! < -1) {
      clipped.rect(x, y(-1), 1, y(Math.max(min[x]!, -SCALE)) - y(-1));
      any = true;
    }
  }
  if (!any) return;
  ctx.fillStyle = colour(host, 'clip');
  ctx.fill(clipped);
  ctx.save();
  ctx.clip(clipped);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineWidth = 1.5 * ratio;
  ctx.beginPath();
  const step = 6 * ratio;
  for (let x = -height; x < width; x += step) {
    ctx.moveTo(x, height);
    ctx.lineTo(x + height, 0);
  }
  ctx.stroke();
  ctx.restore();
}

export function Waveform({ display, stale }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(display);
  latest.current = display;

  useEffect(() => {
    if (canvas.current) draw(canvas.current, display);
  }, [display]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => draw(el, latest.current));
    observer.observe(el);
    // Light and dark mode change the colours.
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    const redraw = () => draw(el, latest.current);
    scheme?.addEventListener?.('change', redraw);
    return () => {
      observer.disconnect();
      scheme?.removeEventListener?.('change', redraw);
    };
  }, []);

  const seconds = display ? display.samples.length / display.sampleRate : 0;
  const label = stale ? STALE_TEXT : display ? waveformLabel(seconds, display.peak) : 'Waveform, not drawn yet';

  return (
    <div class="waveform">
      <div class={`waveform-frame${stale ? ' stale' : ''}`}>
        <canvas id="waveform" ref={canvas} role="img" aria-label={label} />
        <span class="wave-line" aria-hidden="true" />
        <span class="wave-clip" aria-hidden="true" />
        <span class="wave-guide" aria-hidden="true" />
      </div>
      {stale && <p class="waveform-stale">{STALE_TEXT}</p>}
      <p id="waveform-readout" class="readout">
        {display ? readoutText(seconds, display.peak) : 'Length – · Peak –'}
      </p>
    </div>
  );
}
