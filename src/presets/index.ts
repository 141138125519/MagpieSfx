import type { Patch } from '../core/types';
import { validatePatch } from '../core/validate';
import defaultPreset from './default.magpiesfx.json';

export function loadDefaultPreset(): Patch {
  const result = validatePatch(defaultPreset);
  if (!result.ok) throw new Error(`Default preset is invalid: ${JSON.stringify(result.issues)}`);
  return result.patch;
}
