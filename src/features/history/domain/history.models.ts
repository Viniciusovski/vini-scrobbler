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

/** One submission run ("Enviar") as recorded locally. */
export interface HistoryEntry {
  readonly id: string;
  /** ISO-8601. */
  readonly createdAt: string;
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
  /** True when `items` was truncated to protect localStorage quota. */
  readonly itemsTruncated: boolean;
}

export type NewHistoryEntry = Omit<HistoryEntry, 'id' | 'createdAt' | 'tracks' | 'itemsTruncated'>;

export function isHistoryEntryArray(value: unknown): value is HistoryEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: Partial<HistoryEntry> | null) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.id === 'string' &&
        typeof entry.createdAt === 'string' &&
        typeof entry.total === 'number' &&
        Array.isArray(entry.items),
    )
  );
}
