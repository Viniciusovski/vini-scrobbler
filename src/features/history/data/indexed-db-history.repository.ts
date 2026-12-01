import { Injectable, InjectionToken, inject } from '@angular/core';
import { Logger } from '@core/logging/logger.service';
import { isHistoryEntryArray, normalizeEntries, type HistoryEntry } from '../domain/history.models';
import { HistoryRepository } from '../domain/history.repository';
import { LocalStorageHistoryRepository } from './local-storage-history.repository';

/** IndexedDB factory; `null` where the browser offers none (or blocks it). Injected for tests. */
export const INDEXED_DB = new InjectionToken<IDBFactory | null>('INDEXED_DB', {
  providedIn: 'root',
  factory: () => (typeof indexedDB === 'undefined' ? null : indexedDB),
});

export const HISTORY_DB_NAME = 'vini_scrobbler';
const DB_VERSION = 1;
const STORE = 'history';

/** One record per Last.fm account: the whole list is replaced atomically on every save. */
interface HistoryRecord {
  readonly owner: string;
  readonly entries: HistoryEntry[];
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function completion(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Default history adapter.
 *
 * Why IndexedDB: a single Spotify playlist run can produce thousands of items, which would
 * quickly exhaust localStorage's ~5 MB synchronous, string-only quota. IndexedDB stores
 * structured data asynchronously with a quota in the hundreds of MB.
 *
 * Resilience: when IndexedDB is missing or cannot be opened (some private-browsing modes), every
 * call transparently falls back to the localStorage adapter. Existing localStorage history is
 * migrated on first read.
 */
@Injectable({ providedIn: 'root' })
export class IndexedDbHistoryRepository extends HistoryRepository {
  private readonly factory = inject(INDEXED_DB);
  private readonly fallback = inject(LocalStorageHistoryRepository);
  private readonly logger = inject(Logger);
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  async load(username: string): Promise<HistoryEntry[]> {
    const db = await this.open();
    if (!db) return this.fallback.load(username);

    const owner = username.toLowerCase();
    const record = await promisify<HistoryRecord | undefined>(db.transaction(STORE, 'readonly').objectStore(STORE).get(owner));
    if (record && isHistoryEntryArray(record.entries)) return normalizeEntries(record.entries);

    const legacy = await this.fallback.load(username);
    if (legacy.length > 0) {
      await this.save(username, legacy);
      await this.fallback.clear(username);
      this.logger.info('History migrated from localStorage to IndexedDB', { entries: legacy.length });
    }
    return legacy;
  }

  async save(username: string, entries: readonly HistoryEntry[]): Promise<void> {
    const db = await this.open();
    if (!db) return this.fallback.save(username, entries);
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).put({ owner: username.toLowerCase(), entries: [...entries] } satisfies HistoryRecord);
    await completion(transaction);
  }

  async clear(username: string): Promise<void> {
    const db = await this.open();
    if (!db) return this.fallback.clear(username);
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).delete(username.toLowerCase());
    await completion(transaction);
  }

  private open(): Promise<IDBDatabase | null> {
    this.dbPromise ??= new Promise<IDBDatabase | null>((resolve) => {
      if (!this.factory) return resolve(null);
      try {
        const request = this.factory.open(HISTORY_DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'owner' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          this.logger.warn('IndexedDB unavailable, using localStorage for history', { error: String(request.error) });
          resolve(null);
        };
        request.onblocked = () => resolve(null);
      } catch (error) {
        this.logger.warn('IndexedDB unavailable, using localStorage for history', { error: String(error) });
        resolve(null);
      }
    });
    return this.dbPromise;
  }
}
