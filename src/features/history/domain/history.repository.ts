import type { HistoryEntry } from './history.models';

/** Port for history persistence (localStorage today; could be IndexedDB or a server tomorrow). */
export abstract class HistoryRepository {
  abstract load(username: string): HistoryEntry[];
  abstract save(username: string, entries: readonly HistoryEntry[]): void;
  abstract clear(username: string): void;
}
