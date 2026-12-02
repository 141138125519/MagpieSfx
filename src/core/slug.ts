const FALLBACK = 'magpiesfx';

/** Turns a patch name into a safe file name stem (spec section 6). */
export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || FALLBACK;
}

export function defaultWavName(patchName: string): string {
  return `${slugify(patchName)}.wav`;
}

/** Tidies a typed file name: no characters Windows rejects, always ends in .wav. */
export function normaliseWavName(typed: string, patchName: string): string {
  const stem = [...typed]
    .map((c) => (c.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(c) ? '-' : c))
    .join('')
    .trim()
    .replace(/\.wav$/i, '')
    .replace(/[. ]+$/, '');
  return stem === '' ? defaultWavName(patchName) : `${stem}.wav`;
}
