export type Severity = 'error' | 'warning' | 'info' | 'success';

export interface AppError {
  code: string;
  severity: Severity;
  title: string;
  message: string;
  /** Shown under "Technical details". */
  details?: string[];
  actions?: { label: string; run: () => void }[];
}

/** The catalogue entries (spec section 9.4) that this build can raise as banners. */
export const BANNER_SEVERITY = {
  'E-AUDIO-INIT': 'error',
  'E-AUDIO-BLOCKED': 'error',
  'E-RENDER-FAIL': 'error',
  'E-EXPORT-FAIL': 'error',
  'E-UNEXPECTED': 'error',
  'W-CLIPPING': 'warning',
  'W-SILENT': 'warning',
  'W-STORAGE': 'warning',
  'I-EXPORTED': 'success',
  'I-PATCH-SAVED': 'success',
  'I-MODULATORS-REMOVED': 'info',
} as const satisfies Record<string, Severity>;

export type BannerCode = keyof typeof BANNER_SEVERITY;
