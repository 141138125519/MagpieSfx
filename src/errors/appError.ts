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

/** The catalogue entries (spec section 9.4) that the MVP can raise as banners. */
export const BANNER_SEVERITY = {
  'E-RENDER-FAIL': 'error',
  'E-EXPORT-FAIL': 'error',
  'E-UNEXPECTED': 'error',
  'W-CLIPPING': 'warning',
  'I-EXPORTED': 'success',
} as const satisfies Record<string, Severity>;

export type BannerCode = keyof typeof BANNER_SEVERITY;
