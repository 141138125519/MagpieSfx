import type { Patch } from '../core/types';
import { validatePatch } from '../core/validate';

/** Where History is kept in `sessionStorage` (spec section 7.1). */
export const HISTORY_KEY = 'magpiesfx.history.v1';
export const HISTORY_LIMIT = 20;

export interface HistoryEntry {
  id: string;
  /** ISO 8601. */
  savedAt: string;
  /** The complete patch, with every field filled in. */
  patch: Patch;
}

export interface HistoryOptions {
  /** Null when the browser won't give access to storage at all. */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  now?: () => Date;
  newId?: () => string;
  /** Called once, the first time storage can't be used (W-STORAGE). */
  onUnavailable?: () => void;
}

const randomId = () => `h-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

const isEntry = (e: unknown): e is HistoryEntry =>
  typeof e === 'object' &&
  e !== null &&
  typeof (e as HistoryEntry).id === 'string' &&
  typeof (e as HistoryEntry).savedAt === 'string' &&
  !Number.isNaN(Date.parse((e as HistoryEntry).savedAt)) &&
  typeof (e as HistoryEntry).patch === 'object' &&
  (e as HistoryEntry).patch !== null;

/** Anything that isn't a version 1 History is thrown away without a message. */
function parse(text: string | null): HistoryEntry[] {
  if (text === null) return [];
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== 'object' || data === null) return [];
    const { version, entries } = data as { version?: unknown; entries?: unknown };
    if (version !== 1 || !Array.isArray(entries) || !entries.every(isEntry)) return [];
    return entries.slice(0, HISTORY_LIMIT);
  } catch {
    return [];
  }
}

/** The label in the Library, such as "Default · 15:04:32" (D-40). */
export function historyLabel(entry: Pick<HistoryEntry, 'savedAt' | 'patch'>): string {
  const t = new Date(entry.savedAt);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${entry.patch.name} · ${two(t.getHours())}:${two(t.getMinutes())}:${two(t.getSeconds())}`;
}

/**
 * The session's History (spec section 7.1): at most 20 complete patches,
 * newest first. If storage fails, it carries on in memory.
 */
export function createHistory({ storage, now = () => new Date(), newId = randomId, onUnavailable }: HistoryOptions) {
  let usable = storage !== null;
  let warned = false;

  function unavailable() {
    usable = false;
    if (warned) return;
    warned = true;
    onUnavailable?.();
  }

  let entries: HistoryEntry[] = [];
  if (storage) {
    try {
      entries = parse(storage.getItem(HISTORY_KEY));
    } catch {
      unavailable();
    }
  }

  function save() {
    if (!usable || !storage) return;
    try {
      storage.setItem(HISTORY_KEY, JSON.stringify({ version: 1, entries }));
    } catch {
      unavailable();
    }
  }

  return {
    /** Reports W-STORAGE if storage was missing from the start. Call once the page can show it. */
    start() {
      if (storage === null) unavailable();
    },
    entries: (): readonly HistoryEntry[] => entries,
    /** Adds a patch unless it is the same as the newest entry. Returns true if it was added. */
    add(patch: Patch): boolean {
      const json = JSON.stringify(patch);
      if (entries[0] && JSON.stringify(entries[0].patch) === json) return false;
      entries = [{ id: newId(), savedAt: now().toISOString(), patch: JSON.parse(json) as Patch }, ...entries].slice(0, HISTORY_LIMIT);
      save();
      return true;
    },
    /** The entry's patch, checked again. An entry that fails is removed without a message, and the result is null. */
    take(id: string): Patch | null {
      const entry = entries.find((e) => e.id === id);
      if (!entry) return null;
      const result = validatePatch(JSON.parse(JSON.stringify(entry.patch)));
      if (result.ok) return result.patch;
      entries = entries.filter((e) => e !== entry);
      save();
      return null;
    },
  };
}

export type History = ReturnType<typeof createHistory>;
