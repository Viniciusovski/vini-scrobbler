import { Injectable, inject } from '@angular/core';
import { CLOCK } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { type Observable, shareReplay, tap } from 'rxjs';
import type { PlaylistDetails, PlaylistPage } from '../domain/spotify.models';
import { SpotifyRepository } from '../domain/spotify.repository';

interface CacheEntry {
  readonly value$: Observable<PlaylistDetails>;
  expiresAt: number;
}

/**
 * Read access to the user's Spotify playlists.
 *
 * Playlist contents are cached in memory for a few minutes (LRU, bounded), so navigating back
 * and forth between steps does not spend Spotify rate-limit budget. Concurrent requests for the
 * same playlist share one HTTP call. Failed loads are never cached.
 */
@Injectable({ providedIn: 'root' })
export class SpotifyPlaylistService {
  private readonly repository = inject(SpotifyRepository);
  private readonly clock = inject(CLOCK);
  private readonly rules = inject(APP_CONFIG).spotify;
  private readonly cache = new Map<string, CacheEntry>();

  /** One page of the playlists the user owns or follows (Spotify pagination: offset/limit ≤ 50). */
  listPlaylists(offset = 0): Observable<PlaylistPage> {
    return this.repository.listPlaylists(offset, this.rules.playlistPageSize);
  }

  getPlaylist(id: string, options: { readonly forceReload?: boolean } = {}): Observable<PlaylistDetails> {
    const now = this.clock().getTime();
    const hit = this.cache.get(id);
    if (hit && hit.expiresAt > now && !options.forceReload) {
      this.cache.delete(id);
      this.cache.set(id, hit); // refresh LRU position
      return hit.value$;
    }

    const entry: CacheEntry = {
      expiresAt: now + this.rules.playlistCacheTtlMs,
      value$: this.repository
        .getPlaylist(id)
        .pipe(tap({ error: () => this.cache.get(id) === entry && this.cache.delete(id) }), shareReplay({ bufferSize: 1, refCount: false })),
    };
    this.cache.delete(id);
    this.cache.set(id, entry);
    while (this.cache.size > this.rules.maxCachedPlaylists) this.cache.delete(this.cache.keys().next().value as string);
    return entry.value$;
  }

  invalidate(id?: string): void {
    if (id) this.cache.delete(id);
    else this.cache.clear();
  }
}
