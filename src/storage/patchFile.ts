import { NAME_MAX_LENGTH } from '../core/limits';
import { CURRENT_SCHEMA_VERSION, migratePatch } from '../core/migrate';
import type { Patch } from '../core/types';
import { validatePatch, type Issue } from '../core/validate';

export const PATCH_FILE_EXTENSION = '.magpiesfx.json';

/** The largest patch file that is read: 256 KB (spec section 7.2). */
export const PATCH_FILE_MAX_BYTES = 256 * 1024;

/** What went wrong at each load step (spec section 9.4). */
export type ReadFailure =
  | { code: 'E-FILE-TOO-LARGE' }
  | { code: 'E-FILE-READ'; error: unknown }
  | { code: 'E-PATCH-INVALID-JSON'; error: unknown }
  | { code: 'E-PATCH-VERSION-NEWER'; version: number }
  | { code: 'E-PATCH-MIGRATE'; error: unknown }
  /** `raw` is the upgraded file, which the messages use to name fields. */
  | { code: 'E-PATCH-INVALID'; issues: Issue[]; raw: unknown };

export type ReadResult =
  | { ok: true; patch: Patch; ignored: string[] }
  | ({ ok: false } & ReadFailure);

/**
 * Reads a patch file in the order of spec section 7.2: size, read, parse,
 * version, migrate, validate. `ignored` lists the paths of the fields this
 * version doesn't know, which were dropped.
 */
export async function readPatchFile(file: Pick<File, 'size' | 'text'>): Promise<ReadResult> {
  if (file.size > PATCH_FILE_MAX_BYTES) return { ok: false, code: 'E-FILE-TOO-LARGE' };
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    return { ok: false, code: 'E-FILE-READ', error };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, code: 'E-PATCH-INVALID-JSON', error };
  }
  const version = typeof parsed === 'object' && parsed !== null ? (parsed as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (typeof version === 'number' && Number.isInteger(version) && version > CURRENT_SCHEMA_VERSION) {
    return { ok: false, code: 'E-PATCH-VERSION-NEWER', version };
  }
  let raw: unknown;
  try {
    raw = migratePatch(parsed);
  } catch (error) {
    return { ok: false, code: 'E-PATCH-MIGRATE', error };
  }
  const result = validatePatch(raw);
  if (!result.ok) return { ok: false, code: 'E-PATCH-INVALID', issues: result.issues, raw };
  const ignored = result.warnings.filter((w) => w.code === 'unknown-field').map((w) => w.path);
  return { ok: true, patch: result.patch, ignored };
}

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
