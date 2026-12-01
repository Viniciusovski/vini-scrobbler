import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { APP_CONFIG } from '@core/config/app-config';
import { type Observable, map } from 'rxjs';
import type { PlaylistDetails, PlaylistPage, SpotifyConnection } from '../domain/spotify.models';
import { SpotifyRepository } from '../domain/spotify.repository';

/** Adapter: talks to the BFF's `/api/spotify` routes (which hold the Spotify tokens). */
@Injectable()
export class HttpSpotifyRepository extends SpotifyRepository {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(APP_CONFIG).apiBaseUrl}/spotify`;

  getConnection(): Observable<SpotifyConnection> {
    return this.http.get<SpotifyConnection>(`${this.baseUrl}/status`);
  }

  listPlaylists(offset: number, limit: number): Observable<PlaylistPage> {
    return this.http.get<PlaylistPage>(`${this.baseUrl}/playlists`, { params: new HttpParams().set('offset', offset).set('limit', limit) });
  }

  getPlaylist(id: string): Observable<PlaylistDetails> {
    return this.http.get<PlaylistDetails>(`${this.baseUrl}/playlists/${encodeURIComponent(id)}`);
  }

  disconnect(): Observable<void> {
    return this.http.post(`${this.baseUrl}/logout`, null, { observe: 'response' }).pipe(map(() => undefined));
  }

  buildConnectUrl(returnUrl: string): string {
    return `${this.baseUrl}/login?returnUrl=${encodeURIComponent(returnUrl)}`;
  }
}
