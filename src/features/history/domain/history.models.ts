export type HistoryItemStatus = 'accepted' | 'ignored' | 'failed' | 'pending';

export interface HistoryItem {
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  /** UNIX seconds. */
  readonly timestamp: number;
  readonly status: HistoryItemStatus;
  readonly message: string | null;
}

/** Which feature produced the run. */
export type HistorySource = 'manual' | 'spotify-playlist' | 'album';

/** One submission run ("Enviar") as recorded locally. */
export interface HistoryEntry {
  readonly id: string;
  /** ISO-8601. */
  readonly createdAt: string;
  readonly source: HistorySource;
  /** Context of the run, e.g. "Minhas favoritas · 10 músicas × 5". */
  readonly label: string | null;
  readonly total: number;
  readonly accepted: number;
  readonly ignored: number;
  readonly failed: number;
  /** Items left unsent because the user cancelled or the run was halted. */
  readonly notSent: number;
  readonly haltReason: string | null;
  /** Distinct "Artist — Track" labels, for the summary line. */
  readonly tracks: readonly string[];
  readonly items: readonly HistoryItem[];
  /** True when `items` was truncated to protect the storage quota. */
  readonly itemsTruncated: boolean;
}

export type NewHistoryEntry = Omit<HistoryEntry, 'id' | 'createdAt' | 'tracks' | 'itemsTruncated'>;

function isEntry(entry: Partial<HistoryEntry> | null): boolean {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof entry.id === 'string' &&
    typeof entry.createdAt === 'string' &&
    typeof entry.total === 'number' &&
    Array.isArray(entry.items)
  );
}

export function isHistoryEntryArray(value: unknown): value is HistoryEntry[] {
  return Array.isArray(value) && value.every((entry: Partial<HistoryEntry> | null) => isEntry(entry));
}

/** Entries written before `source`/`label` existed were all manual runs. */
export function normalizeEntries(entries: readonly HistoryEntry[]): HistoryEntry[] {
  return entries.map((entry) => ({ ...entry, source: entry.source ?? 'manual', label: entry.label ?? null }));
}
