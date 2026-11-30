import { Injectable, InjectionToken, inject } from '@angular/core';
import { Logger } from '@core/logging/logger.service';

/** Minimal Storage contract so tests and SSR can supply an in-memory implementation. */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class MemoryStore implements KeyValueStore {
  private readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

export const BROWSER_STORAGE = new InjectionToken<KeyValueStore>('BROWSER_STORAGE', {
  providedIn: 'root',
  factory: () => {
    try {
      const probe = '__vs_probe__';
      localStorage.setItem(probe, probe);
      localStorage.removeItem(probe);
      return localStorage;
    } catch {
      return new MemoryStore(); // Private mode / disabled storage.
    }
  },
});

interface Envelope<T> {
  readonly v: number;
  readonly data: T;
}

/**
 * Namespaced, versioned JSON storage. Only non-sensitive data is stored here:
 * the Last.fm session key lives in an httpOnly cookie that JavaScript cannot read.
 */
@Injectable({ providedIn: 'root' })
export class StorageService {
  private static readonly PREFIX = 'vini_scrobbler:';
  private readonly store = inject(BROWSER_STORAGE);
  private readonly logger = inject(Logger);

  read<T>(key: string, version: number, guard: (value: unknown) => value is T): T | null {
    const raw = this.store.getItem(StorageService.PREFIX + key);
    if (raw === null) return null;
    try {
      const envelope = JSON.parse(raw) as Partial<Envelope<unknown>>;
      if (envelope.v !== version || !guard(envelope.data)) {
        this.logger.warn('Discarding stored data with unexpected shape', { key, version: envelope.v });
        this.remove(key);
        return null;
      }
      return envelope.data;
    } catch {
      this.remove(key);
      return null;
    }
  }

  write<T>(key: string, version: number, data: T): boolean {
    try {
      const envelope: Envelope<T> = { v: version, data };
      this.store.setItem(StorageService.PREFIX + key, JSON.stringify(envelope));
      return true;
    } catch (error) {
      this.logger.error('Failed to persist data (quota exceeded?)', { key, error: String(error) });
      return false;
    }
  }

  remove(key: string): void {
    this.store.removeItem(StorageService.PREFIX + key);
  }
}
