import { Injectable, inject } from '@angular/core';
import { StorageService } from '@core/storage/storage.service';
import { isHistoryEntryArray, type HistoryEntry } from '../domain/history.models';
import { HistoryRepository } from '../domain/history.repository';

const SCHEMA_VERSION = 1;

/** History is scoped per Last.fm account so shared browsers do not mix users. */
@Injectable()
export class LocalStorageHistoryRepository extends HistoryRepository {
  private readonly storage = inject(StorageService);

  load(username: string): HistoryEntry[] {
    return this.storage.read(this.key(username), SCHEMA_VERSION, isHistoryEntryArray) ?? [];
  }

  save(username: string, entries: readonly HistoryEntry[]): void {
    let toSave = [...entries];
    // On quota errors keep dropping the oldest half until it fits.
    while (!this.storage.write(this.key(username), SCHEMA_VERSION, toSave) && toSave.length > 1) {
      toSave = toSave.slice(0, Math.ceil(toSave.length / 2));
    }
  }

  clear(username: string): void {
    this.storage.remove(this.key(username));
  }

  private key(username: string): string {
    return `history:${username.toLowerCase()}`;
  }
}
