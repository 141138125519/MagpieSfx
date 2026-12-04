/** Strict decimal parsing. Returns NaN for anything that is not a plain number. */
export function parseNumber(text: string): number {
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text.trim()) ? Number(text) : NaN;
}

/** Slider position (0 to 1) for a value on a logarithmic scale. */
export function toLog(value: number, min: number, max: number): number {
  return Math.log(value / min) / Math.log(max / min);
}

/** Value for a slider position (0 to 1) on a logarithmic scale. */
export function fromLog(position: number, min: number, max: number): number {
  return min * (max / min) ** position;
}

/** Fine steps at low pitch, so one arrow key press always changes the value. */
export function roundFrequency(hz: number): number {
  return hz < 1000 ? Math.round(hz * 10) / 10 : Math.round(hz);
}

export function roundGain(gain: number): number {
  return Math.round(gain * 100) / 100;
}

/** Three significant figures, so one slider step always changes the value. */
export function roundQ(q: number): number {
  return Number(q.toPrecision(3));
}

export function roundDuration(seconds: number): number {
  return Math.round(seconds * 100) / 100;
}

/** Three significant figures, like Q. */
export function roundRate(hz: number): number {
  return Number(hz.toPrecision(3));
}

/** Slider steps for envelope times: hundredths of a second. Typed times keep milliseconds. */
export function roundTime(seconds: number): number {
  return Math.round(seconds * 100) / 100;
}

export function roundEnvDepth(depth: number): number {
  return Math.round(depth * 10) / 10;
}
