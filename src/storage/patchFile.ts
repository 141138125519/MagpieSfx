import { NAME_MAX_LENGTH } from '../core/limits';
import type { Patch } from '../core/types';

export const PATCH_FILE_EXTENSION = '.magpiesfx.json';

/**
 * The patch as a file (spec section 7.2): two-space indented, with
 * `appVersion` added, and the fields in the order of the section 11 examples.
 */
export function serialisePatch(patch: Patch, appVersion: string): string {
  const { schemaVersion, name, seed, duration, export: exportSettings, oscillators, noise, filter, modulation, effects } = patch;
  const file = {
    schemaVersion,
    name,
    appVersion,
    seed,
    duration,
    export: exportSettings,
    oscillators,
    noise,
    ...(filter ? { filter } : {}),
    modulation,
    effects,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** The patch file's name, matching the WAV file's: "Laser 01.wav" gives "Laser 01.magpiesfx.json" (D-43). */
export function patchFileName(wavName: string): string {
  return `${wavName.replace(/\.wav$/i, '')}${PATCH_FILE_EXTENSION}`;
}

/**
 * The sound's name from a tidied WAV file name: the part before ".wav",
 * trimmed, without control characters, and cut to the 60 characters a name
 * may have (D-43). Null if nothing is left.
 */
export function nameFromFileName(wavName: string): string | null {
  const stem = [...wavName.replace(/\.wav$/i, '')]
    .map((c) => {
      const code = c.charCodeAt(0);
      return code < 32 || (code >= 127 && code <= 159) ? '-' : c;
    })
    .slice(0, NAME_MAX_LENGTH)
    .join('')
    .trim();
  return stem === '' ? null : stem;
}
