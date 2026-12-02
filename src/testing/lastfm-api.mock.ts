import type { Provider } from '@angular/core';
import { AppError } from '@core/errors/app-error';
import type { AuthUser } from '@features/auth/domain/auth.models';
import { AuthRepository } from '@features/auth/domain/auth.repository';
import { HistoryRepository } from '@features/history/domain/history.repository';
import type { HistoryEntry } from '@features/history/domain/history.models';
import type {
  RecentScrobble,
  RecentScrobblesPage,
  ScrobbleBatchResult,
  ScrobbleItem,
  ScrobblePayload,
  TrackMetadata,
  TrackSuggestion,
} from '@features/scrobbler/domain/scrobble.models';
import { RecentScrobblesRepository, ScrobbleRepository, TrackCatalogRepository } from '@features/scrobbler/domain/scrobble.repository';
import { type Observable, of, throwError } from 'rxjs';

/**
 * Mock of the Last.fm API as seen through the BFF contract.
 * Fixtures are shaped exactly like real Last.fm data after normalisation by the BFF.
 */
export const LASTFM_FIXTURES = {
  user: { name: 'vini', realName: 'Vinicius', profileUrl: 'https://www.last.fm/user/vini', avatarUrl: null, playCount: 4321 } satisfies AuthUser,
  nothingElseMatters: {
    source: 'lastfm',
    artist: 'Metallica',
    track: 'Nothing Else Matters',
    album: 'Metallica',
    albumArtist: 'Metallica',
    durationSeconds: 388,
    imageUrl: 'https://lastfm.freetls.fastly.net/i/u/300x300/metallica.png',
  } satisfies TrackMetadata,
  suggestions: [
    { source: 'lastfm', artist: 'Metallica', track: 'Nothing Else Matters', listeners: 2_100_000, imageUrl: null },
    { source: 'lastfm', artist: 'Apocalyptica', track: 'Nothing Else Matters', listeners: 300_000, imageUrl: null },
  ] satisfies TrackSuggestion[],
};

/** Builds the BFF answer for a batch: every item accepted unless `ignore` says otherwise. */
export function batchResult(
  payload: readonly ScrobblePayload[],
  ignore: Readonly<Record<number, { code: 1 | 2 | 3 | 4 | 5; message: string }>> = {},
): ScrobbleBatchResult {
  const results = payload.map((p, index) => {
    const ignored = ignore[index];
    return {
      index,
      accepted: !ignored,
      ignoredCode: ignored?.code ?? 0,
      ignoredMessage: ignored?.message ?? null,
      artist: p.artist,
      track: p.track,
      album: p.album ?? null,
      timestamp: p.timestamp,
      corrected: false,
    } as const;
  });
  const accepted = results.filter((r) => r.accepted).length;
  return { accepted, ignored: results.length - accepted, results };
}

type BatchBehaviour = (payload: readonly ScrobblePayload[]) => Observable<ScrobbleBatchResult>;

export class FakeScrobbleRepository extends ScrobbleRepository {
  readonly calls: ScrobblePayload[][] = [];
  private readonly behaviours: BatchBehaviour[] = [];

  /** Queue the behaviour of the next call; defaults to "accept everything". */
  next(behaviour: BatchBehaviour): this {
    this.behaviours.push(behaviour);
    return this;
  }

  failNext(error: AppError): this {
    return this.next(() => throwError(() => error));
  }

  submitBatch(scrobbles: readonly ScrobblePayload[]): Observable<ScrobbleBatchResult> {
    this.calls.push([...scrobbles]);
    const behaviour = this.behaviours.shift();
    return behaviour ? behaviour(scrobbles) : of(batchResult(scrobbles));
  }
}

export class FakeTrackCatalogRepository extends TrackCatalogRepository {
  info: TrackMetadata | null = LASTFM_FIXTURES.nothingElseMatters;
  suggestions: TrackSuggestion[] = LASTFM_FIXTURES.suggestions;
  readonly infoCalls: [string, string][] = [];
  readonly searchCalls: string[] = [];
  failWith: AppError | null = null;

  getTrackInfo(artist: string, track: string): Observable<TrackMetadata | null> {
    this.infoCalls.push([artist, track]);
    return this.failWith ? throwError(() => this.failWith) : of(this.info);
  }

  search(query: string): Observable<TrackSuggestion[]> {
    this.searchCalls.push(query);
    return this.failWith ? throwError(() => this.failWith) : of(this.suggestions);
  }
}

export function makeRecentScrobble(index: number, overrides: Partial<RecentScrobble> = {}): RecentScrobble {
  return {
    artist: 'Metallica',
    track: `Track ${index + 1}`,
    album: 'Ride the Lightning',
    timestamp: 1_736_500_000 - index * 300,
    nowPlaying: false,
    imageUrl: null,
    url: `https://www.last.fm/music/Metallica/_/Track+${index + 1}`,
    ...overrides,
  };
}

/** Simulates user.getRecentTracks paging (`perPage` items per page). */
export class FakeRecentScrobblesRepository extends RecentScrobblesRepository {
  items: RecentScrobble[] = Array.from({ length: 5 }, (_, i) => makeRecentScrobble(i));
  failWith: AppError | null = null;
  readonly calls: number[] = [];

  getRecent(page: number, limit: number): Observable<RecentScrobblesPage> {
    this.calls.push(page);
    if (this.failWith) return throwError(() => this.failWith);
    const start = (page - 1) * limit;
    return of({ items: this.items.slice(start, start + limit), page, totalPages: Math.max(1, Math.ceil(this.items.length / limit)), total: this.items.length });
  }
}

export const proRequiredError = (): AppError =>
  new AppError('forbidden', 'O Last.fm exige assinatura Pro do dono da API key para este recurso.', {
    status: 403,
    code: 'lastfm_pro-required',
    lastfmCode: 33,
  });

export class FakeAuthRepository extends AuthRepository {
  user: AuthUser | null = LASTFM_FIXTURES.user;
  failWith: AppError | null = null;
  logoutCalls = 0;

  getCurrentUser(): Observable<AuthUser | null> {
    return this.failWith ? throwError(() => this.failWith) : of(this.user);
  }

  logout(): Observable<void> {
    this.logoutCalls++;
    return of(undefined);
  }

  buildLoginUrl(returnUrl: string): string {
    return `/api/auth/login?returnUrl=${encodeURIComponent(returnUrl)}`;
  }
}

export class InMemoryHistoryRepository extends HistoryRepository {
  readonly data = new Map<string, HistoryEntry[]>();
  async load(username: string): Promise<HistoryEntry[]> {
    return [...(this.data.get(username) ?? [])];
  }
  async save(username: string, entries: readonly HistoryEntry[]): Promise<void> {
    this.data.set(username, [...entries]);
  }
  async clear(username: string): Promise<void> {
    this.data.delete(username);
  }
}

export interface LastFmMock {
  readonly auth: FakeAuthRepository;
  readonly scrobbles: FakeScrobbleRepository;
  readonly catalog: FakeTrackCatalogRepository;
  readonly history: InMemoryHistoryRepository;
  readonly recent: FakeRecentScrobblesRepository;
  readonly providers: Provider[];
}

/** Binds every port to an in-memory fake. */
export function createLastFmMock(): LastFmMock {
  const auth = new FakeAuthRepository();
  const scrobbles = new FakeScrobbleRepository();
  const catalog = new FakeTrackCatalogRepository();
  const history = new InMemoryHistoryRepository();
  const recent = new FakeRecentScrobblesRepository();
  return {
    auth,
    scrobbles,
    catalog,
    history,
    recent,
    providers: [
      { provide: RecentScrobblesRepository, useValue: recent },
      { provide: AuthRepository, useValue: auth },
      { provide: ScrobbleRepository, useValue: scrobbles },
      { provide: TrackCatalogRepository, useValue: catalog },
      { provide: HistoryRepository, useValue: history },
    ],
  };
}

export function makeItem(overrides: Partial<ScrobbleItem> = {}): ScrobbleItem {
  return {
    id: 'item-1',
    artist: 'Metallica',
    track: 'Nothing Else Matters',
    album: 'Metallica',
    albumArtist: null,
    timestamp: 1_736_500_000,
    durationSeconds: 388,
    status: 'pending',
    message: null,
    corrected: false,
    ...overrides,
  };
}

export const unauthorizedError = (): AppError => new AppError('unauthorized', 'Sessão expirada', { status: 401, lastfmCode: 9 });
export const unavailableError = (): AppError => new AppError('unavailable', 'Last.fm indisponível', { status: 503, lastfmCode: 16, retryable: true });
