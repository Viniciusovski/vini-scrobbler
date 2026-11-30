import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AppError } from '@core/errors/app-error';
import { batchResult, LASTFM_FIXTURES } from '@testing/lastfm-api.mock';
import { bffError, provideHttpTesting } from '@testing/http-testing';
import { provideTestDefaults, sleep } from '@testing/test-providers';
import { firstValueFrom } from 'rxjs';
import type { ScrobblePayload } from '../domain/scrobble.models';
import { HttpScrobbleRepository, HttpTrackCatalogRepository } from './http-scrobble.repository';

describe('HttpScrobbleRepository', () => {
  let repo: HttpScrobbleRepository;
  let http: HttpTestingController;
  const payload: ScrobblePayload[] = [{ artist: 'Metallica', track: 'One', timestamp: 1_736_000_000, duration: 446 }];

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), ...provideHttpTesting(), HttpScrobbleRepository, HttpTrackCatalogRepository] });
    repo = TestBed.inject(HttpScrobbleRepository);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('POSTs the batch with credentials and the anti-CSRF header', async () => {
    const result = firstValueFrom(repo.submitBatch(payload));
    const req = http.expectOne('/api/scrobbles');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ scrobbles: payload });
    expect(req.request.withCredentials).toBeTrue();
    expect(req.request.headers.get('X-Requested-With')).toBe('vini-scrobbler');
    req.flush(batchResult(payload));
    expect((await result).accepted).toBe(1);
  });

  it('rejects empty or oversized batches without calling the API', async () => {
    await expectAsync(firstValueFrom(repo.submitBatch([]))).toBeRejectedWithError(AppError);
    const tooMany = Array.from({ length: 51 }, () => payload[0]!);
    await expectAsync(firstValueFrom(repo.submitBatch(tooMany))).toBeRejectedWithError(AppError);
  });

  it('retries a POST when the BFF marks the failure as retryable (Last.fm 29)', async () => {
    const result = firstValueFrom(repo.submitBatch(payload));
    http.expectOne('/api/scrobbles').flush(bffError('lastfm_rate-limit', 'Rate limit', 29, true), { status: 429, statusText: 'Too Many Requests' });
    await sleep(20);
    http.expectOne('/api/scrobbles').flush(batchResult(payload));
    expect((await result).accepted).toBe(1);
  });

  it('does not retry a POST when the failure is not marked as safe', async () => {
    const result = firstValueFrom(repo.submitBatch(payload));
    http.expectOne('/api/scrobbles').flush(bffError('lastfm_upstream', 'Bad gateway', 8, false), { status: 502, statusText: 'Bad Gateway' });
    const error = (await result.catch((e: unknown) => e)) as AppError;
    expect(error.kind).toBe('unavailable');
    expect(error.lastfmCode).toBe(8);
  });

  describe('HttpTrackCatalogRepository', () => {
    let catalog: HttpTrackCatalogRepository;
    beforeEach(() => (catalog = TestBed.inject(HttpTrackCatalogRepository)));

    it('fetches track info with encoded params', async () => {
      const result = firstValueFrom(catalog.getTrackInfo('Sigur Rós', 'Hoppípolla'));
      const req = http.expectOne((r) => r.url === '/api/tracks/info');
      expect(req.request.params.get('artist')).toBe('Sigur Rós');
      req.flush(LASTFM_FIXTURES.nothingElseMatters);
      expect(await result).toEqual(LASTFM_FIXTURES.nothingElseMatters);
    });

    it('maps 404 to null', async () => {
      const result = firstValueFrom(catalog.getTrackInfo('x', 'y'));
      http.expectOne((r) => r.url === '/api/tracks/info').flush(bffError('track_not_found', 'not found', 6), { status: 404, statusText: 'Not Found' });
      expect(await result).toBeNull();
    });

    it('propagates other errors', async () => {
      const result = firstValueFrom(catalog.getTrackInfo('x', 'y'));
      http.expectOne((r) => r.url === '/api/tracks/info').flush(bffError('internal_error', 'boom'), { status: 500, statusText: 'Error' });
      await expectAsync(result).toBeRejectedWithError(AppError, 'boom');
    });

    it('searches tracks', async () => {
      const result = firstValueFrom(catalog.search('nothing'));
      const req = http.expectOne((r) => r.url === '/api/tracks/search');
      expect(req.request.params.get('q')).toBe('nothing');
      req.flush(LASTFM_FIXTURES.suggestions);
      expect((await result).length).toBe(2);
    });
  });
});
