import { Injectable, inject } from '@angular/core';
import { StorageService } from '@core/storage/storage.service';
import { isHistoryEntryArray, normalizeEntries, type HistoryEntry } from '../domain/history.models';
import { HistoryRepository } from '../domain/history.repository';

const SCHEMA_VERSION = 1;

export function legacyHistoryKey(username: string): string {
  return `history:${username.toLowerCase()}`;
}

/**
 * localStorage adapter (≈5 MB per origin). Used as fallback when IndexedDB is unavailable
 * and as the source of the one-time migration to IndexedDB.
 * History is scoped per Last.fm account so shared browsers do not mix users.
 */
@Injectable({ providedIn: 'root' })
export class LocalStorageHistoryRepository extends HistoryRepository {
  private readonly storage = inject(StorageService);

  async load(username: string): Promise<HistoryEntry[]> {
    return normalizeEntries(this.storage.read(legacyHistoryKey(username), SCHEMA_VERSION, isHistoryEntryArray) ?? []);
  }

  async save(username: string, entries: readonly HistoryEntry[]): Promise<void> {
    let toSave = [...entries];
    // On quota errors keep dropping the oldest half until it fits.
    while (!this.storage.write(legacyHistoryKey(username), SCHEMA_VERSION, toSave) && toSave.length > 1) {
      toSave = toSave.slice(0, Math.ceil(toSave.length / 2));
    }
  }

  async clear(username: string): Promise<void> {
    this.storage.remove(legacyHistoryKey(username));
  }
}
