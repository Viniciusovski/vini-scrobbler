import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { APP_CONFIG } from '@core/config/app-config';
import { toAppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HistoryFacade } from '@features/history/application/history.facade';
import type { RecentScrobble } from '../domain/scrobble.models';
import { RecentScrobblesRepository } from '../domain/scrobble.repository';

/** `lastfm`: the account history from Last.fm. `local`: plays sent by this app (fallback). */
export type RecentScrobblesSource = 'lastfm' | 'local';

export const PRO_REQUIRED_NOTICE =
  'O Last.fm passou a exigir assinatura Pro do dono da API key para que apps leiam o histórico da conta. ' +
  'Enquanto isso, a lista mostra os scrobbles enviados por este app.';

interface RemotePage {
  readonly items: readonly RecentScrobble[];
  readonly total: number;
}

const EMPTY_PAGE: RemotePage = { items: [], total: 0 };

/**
 * "Histórico de scrobbles": the user's Last.fm listening history (user.getRecentTracks), shown
 * one page at a time — only the current page is kept in memory. When Last.fm refuses the read
 * (error 33, Pro required) it degrades to the plays sent by this app, which can be cleared.
 */
@Injectable({ providedIn: 'root' })
export class RecentScrobblesFacade {
  private readonly repository = inject(RecentScrobblesRepository);
  private readonly history = inject(HistoryFacade);
  private readonly auth = inject(AuthFacade);
  private readonly logger = inject(Logger);
  readonly pageSize = inject(APP_CONFIG).history.pageSize;

  private readonly remote = signal<RemotePage>(EMPTY_PAGE);
  private readonly sourceState = signal<RecentScrobblesSource>('lastfm');
  private readonly pageIndexState = signal(0);
  private readonly loadingState = signal(false);
  private readonly errorState = signal<string | null>(null);
  private readonly loadedState = signal(false);
  private request = 0;

  readonly source = this.sourceState.asReadonly();
  readonly loading = this.loadingState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly loaded = this.loadedState.asReadonly();
  readonly notice = computed(() => (this.sourceState() === 'local' ? PRO_REQUIRED_NOTICE : null));

  /** Plays sent by this app that Last.fm accepted, newest first. */
  private readonly localItems = computed<readonly RecentScrobble[]>(() =>
    this.history
      .entries()
      .flatMap((entry) => entry.items)
      .filter((item) => item.status === 'accepted')
      .sort((a, b) => b.timestamp - a.timestamp)
      .map((item) => ({ artist: item.artist, track: item.track, album: item.album, timestamp: item.timestamp, nowPlaying: false, imageUrl: null, url: null })),
  );

  readonly total = computed(() => (this.sourceState() === 'local' ? this.localItems().length : this.remote().total));
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  /** 0-based, always within range (e.g. after clearing). */
  readonly pageIndex = computed(() => Math.min(this.pageIndexState(), this.pageCount() - 1));
  readonly items = computed<readonly RecentScrobble[]>(() => {
    if (this.sourceState() === 'lastfm') return this.remote().items;
    const start = this.pageIndex() * this.pageSize;
    return this.localItems().slice(start, start + this.pageSize);
  });
  /** Last.fm scrobbles cannot be deleted through the API, so only the app's records can be cleared. */
  readonly canClear = computed(() => this.sourceState() === 'local' && this.localItems().length > 0);

  constructor() {
    // Another account → another history.
    effect(() => {
      this.auth.user();
      untracked(() => this.reset());
    });
  }

  /** First page (also used to refresh). */
  load(): void {
    this.fetch(0);
  }

  /** Loads the first page once; later calls are no-ops until `reset`/`load`. */
  ensureLoaded(): void {
    if (!this.loadedState() && !this.loadingState()) this.load();
  }

  goToPage(index: number): void {
    if (index < 0 || index >= this.pageCount() || index === this.pageIndex()) return;
    if (this.sourceState() === 'local') this.pageIndexState.set(index);
    else this.fetch(index);
  }

  /** Removes the records of this app's runs (what the fallback list shows). */
  clear(): void {
    if (!this.canClear()) return;
    this.history.clear();
    this.pageIndexState.set(0);
  }

  private fetch(index: number): void {
    const request = ++this.request;
    this.loadingState.set(true);
    this.errorState.set(null);
    this.repository.getRecent(index + 1, this.pageSize).subscribe({
      next: (result) => {
        if (request !== this.request) return;
        this.remote.set({ items: result.items, total: result.total });
        this.pageIndexState.set(Math.max(0, result.page - 1));
        this.sourceState.set('lastfm');
        this.finish();
      },
      error: (error: unknown) => {
        if (request !== this.request) return;
        const appError = toAppError(error);
        if (appError.code === 'lastfm_pro-required') {
          this.logger.info('Last.fm history needs Pro; showing plays sent by this app');
          this.sourceState.set('local');
          this.pageIndexState.set(index);
        } else {
          this.logger.warn('Could not load recent scrobbles', { kind: appError.kind, code: appError.code });
          this.errorState.set(appError.message);
        }
        this.finish();
      },
    });
  }

  private finish(): void {
    this.loadingState.set(false);
    this.loadedState.set(true);
  }

  private reset(): void {
    this.request++;
    this.remote.set(EMPTY_PAGE);
    this.sourceState.set('lastfm');
    this.pageIndexState.set(0);
    this.loadingState.set(false);
    this.errorState.set(null);
    this.loadedState.set(false);
  }
}
