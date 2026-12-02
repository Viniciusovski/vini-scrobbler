import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { toAppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HistoryFacade } from '@features/history/application/history.facade';
import type { RecentScrobble } from '../domain/scrobble.models';
import { RecentScrobblesRepository } from '../domain/scrobble.repository';

/** `lastfm`: the account history from Last.fm. `local`: plays sent by this app (fallback). */
export type RecentScrobblesSource = 'lastfm' | 'local';

export const RECENT_PAGE_SIZE = 50;
/** Most recent local plays shown in the fallback list. */
const LOCAL_LIMIT = 200;

export const PRO_REQUIRED_NOTICE =
  'O Last.fm passou a exigir assinatura Pro do dono da API key para que apps leiam o histórico da conta. ' +
  'Enquanto isso, a lista mostra os scrobbles enviados por este app.';

interface RemoteState {
  readonly items: readonly RecentScrobble[];
  readonly page: number;
  readonly totalPages: number;
  readonly total: number;
}

const EMPTY_REMOTE: RemoteState = { items: [], page: 0, totalPages: 0, total: 0 };

/**
 * "Histórico de scrobbles": the user's Last.fm listening history (user.getRecentTracks),
 * paginated. When Last.fm refuses the read (error 33, Pro required) it degrades gracefully to
 * the plays this app has sent, which stay live as new runs are recorded.
 */
@Injectable({ providedIn: 'root' })
export class RecentScrobblesFacade {
  private readonly repository = inject(RecentScrobblesRepository);
  private readonly history = inject(HistoryFacade);
  private readonly auth = inject(AuthFacade);
  private readonly logger = inject(Logger);

  private readonly remote = signal<RemoteState>(EMPTY_REMOTE);
  private readonly sourceState = signal<RecentScrobblesSource>('lastfm');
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
      .slice(0, LOCAL_LIMIT)
      .map((item) => ({ artist: item.artist, track: item.track, album: item.album, timestamp: item.timestamp, nowPlaying: false, imageUrl: null, url: null })),
  );

  readonly items = computed(() => (this.sourceState() === 'local' ? this.localItems() : this.remote().items));
  readonly total = computed(() => (this.sourceState() === 'local' ? this.localItems().length : this.remote().total));
  readonly hasMore = computed(() => this.sourceState() === 'lastfm' && this.remote().page < this.remote().totalPages);

  constructor() {
    // Another account → another history.
    effect(() => {
      this.auth.user();
      untracked(() => this.reset());
    });
  }

  /** First page (also used to refresh). */
  load(): void {
    this.fetch(1, true);
  }

  /** Loads the first page once; later calls are no-ops until `reset`/`load`. */
  ensureLoaded(): void {
    if (!this.loadedState() && !this.loadingState()) this.load();
  }

  loadMore(): void {
    if (this.hasMore() && !this.loadingState()) this.fetch(this.remote().page + 1, false);
  }

  private fetch(page: number, replace: boolean): void {
    const request = ++this.request;
    this.loadingState.set(true);
    this.errorState.set(null);
    this.repository.getRecent(page, RECENT_PAGE_SIZE).subscribe({
      next: (result) => {
        if (request !== this.request) return;
        this.remote.update((current) => ({
          items: replace ? result.items : [...current.items, ...result.items],
          page: result.page,
          totalPages: result.totalPages,
          total: result.total,
        }));
        this.sourceState.set('lastfm');
        this.finish();
      },
      error: (error: unknown) => {
        if (request !== this.request) return;
        const appError = toAppError(error);
        if (appError.code === 'lastfm_pro-required') {
          this.logger.info('Last.fm history needs Pro; showing plays sent by this app');
          this.sourceState.set('local');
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
    this.remote.set(EMPTY_REMOTE);
    this.sourceState.set('lastfm');
    this.loadingState.set(false);
    this.errorState.set(null);
    this.loadedState.set(false);
  }
}
