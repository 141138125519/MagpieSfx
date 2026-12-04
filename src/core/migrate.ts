/** The patch format this version writes and understands (spec section 7.2). */
export const CURRENT_SCHEMA_VERSION = 1;

type Raw = Record<string, unknown>;

/** Upgrades a patch from format N to format N + 1. */
export type Migration = (raw: Raw) => Raw;

/** One step per older format. Only format 1 exists, so there are none yet. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

/** Thrown when an older patch can't be upgraded (E-PATCH-MIGRATE). */
export class MigrateError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'MigrateError';
  }
}

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Upgrades an older patch to the current format, one step at a time.
 * Anything that isn't an older format, including a missing or wrong version,
 * is passed on unchanged for the validator to report. Throws MigrateError if
 * a step is missing or fails. `migrations` and `current` can be replaced in tests.
 */
export function migratePatch(
  raw: unknown,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  current = CURRENT_SCHEMA_VERSION,
): unknown {
  if (!isObject(raw)) return raw;
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version >= current) {
    return raw;
  }
  let patch = raw;
  for (let v = version; v < current; v++) {
    const step = migrations[v];
    if (!step) throw new MigrateError(`No upgrade from format ${v} to format ${v + 1}.`);
    try {
      patch = { ...step(patch), schemaVersion: v + 1 };
    } catch (error) {
      throw new MigrateError(`Upgrading from format ${v} to format ${v + 1} failed.`, { cause: error });
    }
  }
  return patch;
}
