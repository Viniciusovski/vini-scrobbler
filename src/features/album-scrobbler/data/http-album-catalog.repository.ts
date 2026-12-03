import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { APP_CONFIG } from '@core/config/app-config';
import type { Observable } from 'rxjs';
import { AlbumCatalogRepository } from '../domain/album-catalog.repository';
import type { AlbumDetails, AlbumPage, AlbumSummary, Artist } from '../domain/album.models';

/** Adapter: the BFF's `/api/catalog` routes (backed by the public Deezer catalogue). */
@Injectable()
export class HttpAlbumCatalogRepository extends AlbumCatalogRepository {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(APP_CONFIG).apiBaseUrl}/catalog`;

  searchArtists(query: string): Observable<Artist[]> {
    return this.http.get<Artist[]>(`${this.baseUrl}/artists`, { params: new HttpParams().set('q', query) });
  }

  getArtistAlbums(artistId: string, index: number, limit: number): Observable<AlbumPage> {
    return this.http.get<AlbumPage>(`${this.baseUrl}/artists/${encodeURIComponent(artistId)}/albums`, {
      params: new HttpParams().set('index', index).set('limit', limit),
    });
  }

  searchAlbums(query: string): Observable<AlbumSummary[]> {
    return this.http.get<AlbumSummary[]>(`${this.baseUrl}/albums`, { params: new HttpParams().set('q', query) });
  }

  getAlbum(albumId: string): Observable<AlbumDetails> {
    return this.http.get<AlbumDetails>(`${this.baseUrl}/albums/${encodeURIComponent(albumId)}`);
  }
}
