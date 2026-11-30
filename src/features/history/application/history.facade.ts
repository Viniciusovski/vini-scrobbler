import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { CLOCK, ID_GENERATOR } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { AuthFacade } from '@features/auth/application/auth.facade';
import type { HistoryEntry, NewHistoryEntry } from '../domain/history.models';
import { HistoryRepository } from '../domain/history.repository';

/** Upper bound of items stored per entry (localStorage is ~5 MB per origin). */
export const MAX_ITEMS_PER_ENTRY = 250;

@Injectable({ providedIn: 'root' })
export class HistoryFacade {
  private readonly repository = inject(HistoryRepository);
  private readonly auth = inject(AuthFacade);
  private readonly clock = inject(CLOCK);
  private readonly newId = inject(ID_GENERATOR);
  private readonly maxEntries = inject(APP_CONFIG).history.maxEntries;

  private readonly entriesState = signal<readonly HistoryEntry[]>([]);

  /** Newest first. */
  readonly entries = this.entriesState.asReadonly();
  readonly isEmpty = computed(() => this.entriesState().length === 0);
  readonly totals = computed(() =>
    this.entriesState().reduce(
      (acc, entry) => ({ runs: acc.runs + 1, accepted: acc.accepted + entry.accepted, ignored: acc.ignored + entry.ignored, failed: acc.failed + entry.failed }),
      { runs: 0, accepted: 0, ignored: 0, failed: 0 },
    ),
  );

  constructor() {
    // Reload whenever the signed-in account changes.
    effect(() => {
      const username = this.auth.user()?.name;
      untracked(() => this.entriesState.set(username ? this.repository.load(username) : []));
    });
  }

  record(run: NewHistoryEntry): HistoryEntry | null {
    const username = this.auth.user()?.name;
    if (!username) return null;

    const entry: HistoryEntry = {
      ...run,
      id: this.newId(),
      createdAt: this.clock().toISOString(),
      tracks: [...new Set(run.items.map((item) => `${item.artist} — ${item.track}`))],
      items: run.items.slice(0, MAX_ITEMS_PER_ENTRY),
      itemsTruncated: run.items.length > MAX_ITEMS_PER_ENTRY,
    };
    this.persist(username, [entry, ...this.entriesState()].slice(0, this.maxEntries));
    return entry;
  }

  remove(id: string): void {
    const username = this.auth.user()?.name;
    if (username) this.persist(username, this.entriesState().filter((entry) => entry.id !== id));
  }

  clear(): void {
    const username = this.auth.user()?.name;
    if (!username) return;
    this.repository.clear(username);
    this.entriesState.set([]);
  }

  private persist(username: string, entries: readonly HistoryEntry[]): void {
    this.entriesState.set(entries);
    this.repository.save(username, entries);
  }
}
