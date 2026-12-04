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

/** The catalogue entries (spec section 9.4) shown as banners. E-PATCH-INVALID is a dialog instead. */
export const BANNER_SEVERITY = {
  'E-AUDIO-INIT': 'error',
  'E-AUDIO-BLOCKED': 'error',
  'E-RENDER-FAIL': 'error',
  'E-EXPORT-FAIL': 'error',
  'E-UNEXPECTED': 'error',
  'E-FILE-TOO-LARGE': 'error',
  'E-FILE-READ': 'error',
  'E-PATCH-INVALID-JSON': 'error',
  'E-PATCH-VERSION-NEWER': 'error',
  'E-PATCH-MIGRATE': 'error',
  'W-CLIPPING': 'warning',
  'W-SILENT': 'warning',
  'W-STORAGE': 'warning',
  'W-PATCH-UNKNOWN-FIELDS': 'warning',
  'I-EXPORTED': 'success',
  'I-PATCH-SAVED': 'success',
  'I-PATCH-LOADED': 'success',
  'I-MODULATORS-REMOVED': 'info',
} as const satisfies Record<string, Severity>;

export type BannerCode = keyof typeof BANNER_SEVERITY;
