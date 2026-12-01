import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { CLOCK, ID_GENERATOR } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { Logger } from '@core/logging/logger.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import type { HistoryEntry, NewHistoryEntry } from '../domain/history.models';
import { HistoryRepository } from '../domain/history.repository';

/**
 * Operation history (RN15), scoped to the signed-in Last.fm account.
 * State lives in signals; persistence is asynchronous and never blocks the UI.
 */
@Injectable({ providedIn: 'root' })
export class HistoryFacade {
  private readonly repository = inject(HistoryRepository);
  private readonly auth = inject(AuthFacade);
  private readonly clock = inject(CLOCK);
  private readonly newId = inject(ID_GENERATOR);
  private readonly logger = inject(Logger);
  private readonly config = inject(APP_CONFIG).history;

  private readonly entriesState = signal<readonly HistoryEntry[]>([]);
  private readonly loadingState = signal(false);
  /** Incremented on every account switch so late loads for a previous user are discarded. */
  private generation = 0;
  /** Account the in-memory entries belong to. */
  private owner: string | undefined;
  private pendingLoad: Promise<void> = Promise.resolve();

  /** Newest first. */
  readonly entries = this.entriesState.asReadonly();
  readonly loading = this.loadingState.asReadonly();
  readonly isEmpty = computed(() => this.entriesState().length === 0);
  readonly totals = computed(() =>
    this.entriesState().reduce(
      (acc, entry) => ({
        runs: acc.runs + 1,
        accepted: acc.accepted + entry.accepted,
        ignored: acc.ignored + entry.ignored,
        failed: acc.failed + entry.failed,
      }),
      { runs: 0, accepted: 0, ignored: 0, failed: 0 },
    ),
  );

  constructor() {
    // Reload whenever the signed-in account changes.
    effect(() => {
      const username = this.auth.user()?.name;
      untracked(() => this.loadFor(username));
    });
  }

  /** Resolves once the history of the current account has been read (useful for tests and guards). */
  whenLoaded(): Promise<void> {
    return this.pendingLoad;
  }

  record(run: NewHistoryEntry): HistoryEntry | null {
    const username = this.auth.user()?.name;
    if (!username) return null;
    this.adoptOwner(username);

    const maxItems = this.config.maxItemsPerEntry;
    const entry: HistoryEntry = {
      ...run,
      id: this.newId(),
      createdAt: this.clock().toISOString(),
      tracks: [...new Set(run.items.map((item) => `${item.artist} — ${item.track}`))],
      items: run.items.slice(0, maxItems),
      itemsTruncated: run.items.length > maxItems,
    };
    this.persist(username, [entry, ...this.entriesState()].slice(0, this.config.maxEntries));
    return entry;
  }

  remove(id: string): void {
    const username = this.auth.user()?.name;
    if (username)
      this.persist(
        username,
        this.entriesState().filter((entry) => entry.id !== id),
      );
  }

  clear(): void {
    const username = this.auth.user()?.name;
    if (!username) return;
    this.entriesState.set([]);
    this.repository.clear(username).catch((error: unknown) => this.logger.error('Failed to clear history', { error: String(error) }));
  }

  private loadFor(username: string | undefined): void {
    const generation = ++this.generation;
    this.adoptOwner(username);
    if (!username) {
      this.loadingState.set(false);
      this.pendingLoad = Promise.resolve();
      return;
    }
    this.loadingState.set(true);
    this.pendingLoad = this.repository
      .load(username)
      .then((stored) => {
        if (generation !== this.generation) return;
        // Runs recorded while the load was in flight come first (they are the newest).
        const recorded = this.entriesState();
        const known = new Set(recorded.map((entry) => entry.id));
        this.entriesState.set([...recorded, ...stored.filter((entry) => !known.has(entry.id))].slice(0, this.config.maxEntries));
        if (recorded.length > 0) void this.save(username, this.entriesState());
      })
      .catch((error: unknown) => this.logger.error('Failed to load history', { error: String(error) }))
      .finally(() => {
        if (generation === this.generation) this.loadingState.set(false);
      });
  }

  /** Entries in memory never leak from one account to another. */
  private adoptOwner(username: string | undefined): void {
    if (this.owner?.toLowerCase() !== username?.toLowerCase()) this.entriesState.set([]);
    this.owner = username;
  }

  private persist(username: string, entries: readonly HistoryEntry[]): void {
    this.entriesState.set(entries);
    void this.save(username, entries);
  }

  private async save(username: string, entries: readonly HistoryEntry[]): Promise<void> {
    try {
      await this.repository.save(username, entries);
    } catch (error) {
      this.logger.error('Failed to persist history', { error: String(error) });
    }
  }
}
