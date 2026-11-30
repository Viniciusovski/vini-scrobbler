import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MemoryStore, StorageService } from '@core/storage/storage.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { createLastFmMock, LASTFM_FIXTURES, type LastFmMock } from '@testing/lastfm-api.mock';
import { provideTestDefaults } from '@testing/test-providers';
import { HistoryFacade, MAX_ITEMS_PER_ENTRY } from './application/history.facade';
import { LocalStorageHistoryRepository } from './data/local-storage-history.repository';
import { isHistoryEntryArray, type HistoryEntry, type HistoryItem, type NewHistoryEntry } from './domain/history.models';

const item = (i: number): HistoryItem => ({ artist: 'Metallica', track: i % 2 ? 'One' : 'Fade to Black', album: null, timestamp: 1_736_000_000 + i, status: 'accepted', message: null });
const run = (count: number): NewHistoryEntry => ({
  total: count,
  accepted: count,
  ignored: 0,
  failed: 0,
  notSent: 0,
  haltReason: null,
  items: Array.from({ length: count }, (_, i) => item(i)),
});

describe('history feature', () => {
  describe('HistoryFacade', () => {
    let facade: HistoryFacade;
    let mock: LastFmMock;

    beforeEach(async () => {
      mock = createLastFmMock();
      TestBed.configureTestingModule({ providers: [...provideTestDefaults(), provideRouter([{ path: '**', children: [] }]), ...mock.providers] });
      await TestBed.inject(AuthFacade).init();
      facade = TestBed.inject(HistoryFacade);
      TestBed.tick();
    });

    it('records a run with id, timestamp and distinct track labels', () => {
      const entry = facade.record(run(3))!;
      expect(entry.id).toBe('id-1');
      expect(entry.createdAt).toBe(new Date(2025, 0, 10, 12).toISOString());
      expect(entry.tracks).toEqual(['Metallica — Fade to Black', 'Metallica — One']);
      expect(facade.entries()[0]).toBe(entry);
      expect(mock.history.load('vini').length).toBe(1);
    });

    it('keeps newest first and caps the number of entries', () => {
      for (let i = 1; i <= 7; i++) facade.record(run(i));
      expect(facade.entries().length).toBe(5);
      expect(facade.entries()[0]!.total).toBe(7);
      expect(facade.totals()).toEqual({ runs: 5, accepted: 3 + 4 + 5 + 6 + 7, ignored: 0, failed: 0 });
    });

    it('truncates very large runs', () => {
      const entry = facade.record(run(MAX_ITEMS_PER_ENTRY + 10))!;
      expect(entry.items.length).toBe(MAX_ITEMS_PER_ENTRY);
      expect(entry.itemsTruncated).toBeTrue();
    });

    it('removes and clears entries', () => {
      const a = facade.record(run(1))!;
      facade.record(run(2));
      facade.remove(a.id);
      expect(facade.entries().map((e) => e.total)).toEqual([2]);
      facade.clear();
      expect(facade.isEmpty()).toBeTrue();
      expect(mock.history.data.has('vini')).toBeFalse();
    });

    it('loads entries of the signed-in user and empties on logout', async () => {
      mock.history.save('vini', [{ ...facade.record(run(1))!, id: 'stored' }]);
      TestBed.resetTestingModule();
      const fresh = createLastFmMock();
      fresh.history.save('vini', mock.history.load('vini'));
      TestBed.configureTestingModule({ providers: [...provideTestDefaults(), provideRouter([{ path: '**', children: [] }]), ...fresh.providers] });
      const auth = TestBed.inject(AuthFacade);
      const history = TestBed.inject(HistoryFacade);
      await auth.init();
      TestBed.tick();
      expect(history.entries()[0]!.id).toBe('stored');
      await auth.logout();
      TestBed.tick();
      expect(history.isEmpty()).toBeTrue();
    });

    it('ignores writes when nobody is signed in', async () => {
      await TestBed.inject(AuthFacade).logout();
      expect(facade.record(run(1))).toBeNull();
      facade.remove('x');
      facade.clear();
      expect(facade.isEmpty()).toBeTrue();
    });
  });

  describe('LocalStorageHistoryRepository', () => {
    let repo: LocalStorageHistoryRepository;
    let store: MemoryStore;
    const entry = (id: string): HistoryEntry => ({ ...run(1), id, createdAt: '2025-01-01T00:00:00.000Z', tracks: [], itemsTruncated: false });

    beforeEach(() => {
      store = new MemoryStore();
      TestBed.configureTestingModule({ providers: [...provideTestDefaults({ storage: store }), LocalStorageHistoryRepository] });
      repo = TestBed.inject(LocalStorageHistoryRepository);
    });

    it('stores entries per user (case-insensitive)', () => {
      repo.save('Vini', [entry('a')]);
      expect(repo.load('vini').map((e) => e.id)).toEqual(['a']);
      expect(repo.load('other')).toEqual([]);
      repo.clear('VINI');
      expect(repo.load('vini')).toEqual([]);
    });

    it('drops the oldest entries until the data fits the quota', () => {
      const storage = TestBed.inject(StorageService);
      const write = spyOn(storage, 'write').and.returnValues(false, false, true);
      repo.save('vini', [entry('1'), entry('2'), entry('3'), entry('4')]);
      expect(write.calls.mostRecent().args[2]).toEqual([entry('1')]);
    });

    it('validates stored shape', () => {
      expect(isHistoryEntryArray([entry('a')])).toBeTrue();
      expect(isHistoryEntryArray([{ id: 1 }])).toBeFalse();
      expect(isHistoryEntryArray('x')).toBeFalse();
      expect(isHistoryEntryArray([null])).toBeFalse();
    });
  });

  it('fixtures expose a valid user', () => expect(LASTFM_FIXTURES.user.name).toBe('vini'));
});
