import { Injectable, inject } from '@angular/core';
import { Logger } from '@core/logging/logger.service';
import { type Observable, catchError, map, of, shareReplay } from 'rxjs';
import type { TrackMetadata, TrackSuggestion } from '../domain/scrobble.models';
import { TrackCatalogRepository } from '../domain/scrobble.repository';

const MAX_CACHE_ENTRIES = 200;

/**
 * Autocomplete and metadata (duration/album) lookups with an in-memory LRU cache,
 * so typing back and forth does not spend Last.fm rate-limit budget.
 * Lookup failures are never fatal: the form simply keeps the user's values.
 */
@Injectable({ providedIn: 'root' })
export class TrackLookupService {
  private readonly repository = inject(TrackCatalogRepository);
  private readonly logger = inject(Logger);
  private readonly infoCache = new Map<string, Observable<TrackMetadata | null>>();
  private readonly searchCache = new Map<string, Observable<TrackSuggestion[]>>();

  getTrackInfo(artist: string, track: string): Observable<TrackMetadata | null> {
    const key = `${artist.trim().toLowerCase()}\u0000${track.trim().toLowerCase()}`;
    return this.cached(this.infoCache, key, () =>
      this.repository.getTrackInfo(artist.trim(), track.trim()).pipe(
        catchError((error: unknown) => {
          this.logger.debug('Track info lookup failed', { error: String(error) });
          this.infoCache.delete(key);
          return of(null);
        }),
      ),
    );
  }

  search(query: string): Observable<TrackSuggestion[]> {
    const key = query.trim().toLowerCase();
    if (key.length < 2) return of([]);
    return this.cached(this.searchCache, key, () =>
      this.repository.search(query.trim()).pipe(
        map((suggestions) => suggestions.slice(0, 8)),
        catchError(() => {
          this.searchCache.delete(key);
          return of([]);
        }),
      ),
    );
  }

  private cached<T>(cache: Map<string, Observable<T>>, key: string, factory: () => Observable<T>): Observable<T> {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit); // refresh LRU position
      return hit;
    }
    const value = factory().pipe(shareReplay({ bufferSize: 1, refCount: false }));
    cache.set(key, value);
    if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
    return value;
  }
}
