import type { HistoryEntry } from './history.models';

/**
 * Port for history persistence. Asynchronous so the default adapter can be IndexedDB
 * (large quota, off the main thread); a localStorage adapter remains as fallback.
 */
export abstract class HistoryRepository {
  abstract load(username: string): Promise<HistoryEntry[]>;
  abstract save(username: string, entries: readonly HistoryEntry[]): Promise<void>;
  abstract clear(username: string): Promise<void>;
}
