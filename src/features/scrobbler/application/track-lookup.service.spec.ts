import { TestBed } from '@angular/core/testing';
import { AppError } from '@core/errors/app-error';
import { FakeTrackCatalogRepository, LASTFM_FIXTURES } from '@testing/lastfm-api.mock';
import { provideTestDefaults } from '@testing/test-providers';
import { firstValueFrom } from 'rxjs';
import { TrackCatalogRepository } from '../domain/scrobble.repository';
import { TrackLookupService } from './track-lookup.service';

describe('TrackLookupService', () => {
  let service: TrackLookupService;
  let catalog: FakeTrackCatalogRepository;

  beforeEach(() => {
    catalog = new FakeTrackCatalogRepository();
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), { provide: TrackCatalogRepository, useValue: catalog }] });
    service = TestBed.inject(TrackLookupService);
  });

  it('returns metadata and caches by normalised key', async () => {
    expect(await firstValueFrom(service.getTrackInfo('Metallica', 'Nothing Else Matters'))).toEqual(LASTFM_FIXTURES.nothingElseMatters);
    await firstValueFrom(service.getTrackInfo(' metallica ', 'NOTHING ELSE MATTERS'));
    expect(catalog.infoCalls.length).toBe(1);
  });

  it('swallows lookup errors and does not cache them', async () => {
    catalog.failWith = new AppError('unavailable', 'x');
    expect(await firstValueFrom(service.getTrackInfo('a', 'b'))).toBeNull();
    catalog.failWith = null;
    expect(await firstValueFrom(service.getTrackInfo('a', 'b'))).not.toBeNull();
    expect(catalog.infoCalls.length).toBe(2);
  });

  it('searches only with 2+ characters and caches results', async () => {
    expect(await firstValueFrom(service.search('a'))).toEqual([]);
    expect((await firstValueFrom(service.search('nothing'))).length).toBe(2);
    await firstValueFrom(service.search('Nothing'));
    expect(catalog.searchCalls).toEqual(['nothing']);
  });

  it('returns an empty list when search fails', async () => {
    catalog.failWith = new AppError('network', 'offline');
    expect(await firstValueFrom(service.search('nothing'))).toEqual([]);
  });

  it('evicts the least recently used entry when full', async () => {
    for (let i = 0; i < 201; i++) await firstValueFrom(service.search(`query-${i}`));
    await firstValueFrom(service.search('query-0'));
    expect(catalog.searchCalls.filter((q) => q === 'query-0').length).toBe(2);
  });
});
