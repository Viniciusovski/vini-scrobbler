import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { APP_CONFIG } from '@core/config/app-config';
import { AppError } from '@core/errors/app-error';
import { withRetryPolicy } from '@core/http/http-context';
import { type Observable, catchError, of, throwError } from 'rxjs';
import type { RecentScrobblesPage, ScrobbleBatchResult, ScrobblePayload, TrackMetadata, TrackSuggestion } from '../domain/scrobble.models';
import { RecentScrobblesRepository, ScrobbleRepository, TrackCatalogRepository } from '../domain/scrobble.repository';

@Injectable()
export class HttpScrobbleRepository extends ScrobbleRepository {
  private readonly http = inject(HttpClient);
  private readonly config = inject(APP_CONFIG);

  submitBatch(scrobbles: readonly ScrobblePayload[]): Observable<ScrobbleBatchResult> {
    if (scrobbles.length === 0 || scrobbles.length > this.config.scrobble.maxBatchSize) {
      return throwError(() => new AppError('validation', `Um lote deve ter entre 1 e ${this.config.scrobble.maxBatchSize} scrobbles.`));
    }
    return this.http.post<ScrobbleBatchResult>(
      `${this.config.apiBaseUrl}/scrobbles`,
      { scrobbles },
      // Retried only when the BFF says Last.fm processed nothing (rate limit / temporary outage).
      { context: withRetryPolicy({ enabled: true, allowNonIdempotent: true }) },
    );
  }
}

@Injectable()
export class HttpTrackCatalogRepository extends TrackCatalogRepository {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(APP_CONFIG).apiBaseUrl}/tracks`;

  getTrackInfo(artist: string, track: string): Observable<TrackMetadata | null> {
    const params = new HttpParams().set('artist', artist).set('track', track);
    return this.http
      .get<TrackMetadata>(`${this.baseUrl}/info`, { params })
      .pipe(catchError((error: unknown) => (error instanceof AppError && error.kind === 'not-found' ? of(null) : throwError(() => error))));
  }

  search(query: string): Observable<TrackSuggestion[]> {
    return this.http.get<TrackSuggestion[]>(`${this.baseUrl}/search`, { params: new HttpParams().set('q', query).set('limit', 8) });
  }
}

@Injectable()
export class HttpRecentScrobblesRepository extends RecentScrobblesRepository {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(APP_CONFIG).apiBaseUrl}/scrobbles/recent`;

  getRecent(page: number, limit: number): Observable<RecentScrobblesPage> {
    return this.http.get<RecentScrobblesPage>(this.baseUrl, { params: new HttpParams().set('page', page).set('limit', limit) });
  }
}
