import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MemoryStore, StorageService } from '@core/storage/storage.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { createLastFmMock, LASTFM_FIXTURES, type LastFmMock } from '@testing/lastfm-api.mock';
import { provideTestDefaults, TEST_CONFIG } from '@testing/test-providers';
import { IDBFactory } from 'fake-indexeddb';
import { HistoryFacade } from './application/history.facade';
import { INDEXED_DB, IndexedDbHistoryRepository } from './data/indexed-db-history.repository';
import { LocalStorageHistoryRepository, legacyHistoryKey } from './data/local-storage-history.repository';
import { isHistoryEntryArray, normalizeEntries, type HistoryEntry, type HistoryItem, type NewHistoryEntry } from './domain/history.models';
import { HistoryRepository } from './domain/history.repository';

const item = (i: number): HistoryItem => ({
  artist: 'Metallica',
  track: i % 2 ? 'One' : 'Fade to Black',
  album: null,
  timestamp: 1_736_000_000 + i,
  status: 'accepted',
  message: null,
});
const run = (count: number, overrides: Partial<NewHistoryEntry> = {}): NewHistoryEntry => ({
  source: 'manual',
  label: null,
  total: count,
  accepted: count,
  ignored: 0,
  failed: 0,
  notSent: 0,
  haltReason: null,
  items: Array.from({ length: count }, (_, i) => item(i)),
  ...overrides,
});
const entry = (id: string, overrides: Partial<HistoryEntry> = {}): HistoryEntry => ({
  ...run(1),
  id,
  createdAt: '2025-01-01T00:00:00.000Z',
  tracks: [],
  itemsTruncated: false,
  ...overrides,
});
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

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
      await facade.whenLoaded();
    });

    it('records a run with id, timestamp, source and distinct track labels', async () => {
      const recorded = facade.record(run(3, { source: 'spotify-playlist', label: 'Minha playlist · 3 música(s) × 1' }))!;
      expect(recorded.id).toBe('id-1');
      expect(recorded.createdAt).toBe(new Date(2025, 0, 10, 12).toISOString());
      expect(recorded.tracks).toEqual(['Metallica — Fade to Black', 'Metallica — One']);
      expect(recorded.source).toBe('spotify-playlist');
      expect(facade.entries()[0]).toBe(recorded);
      await flush();
      expect((await mock.history.load('vini')).length).toBe(1);
    });

    it('keeps newest first and caps the number of entries', () => {
      for (let i = 1; i <= 7; i++) facade.record(run(i));
      expect(facade.entries().length).toBe(5);
      expect(facade.entries()[0]!.total).toBe(7);
      expect(facade.totals()).toEqual({ runs: 5, accepted: 3 + 4 + 5 + 6 + 7, ignored: 0, failed: 0 });
    });

    it('truncates very large runs to the configured item cap', () => {
      const max = TEST_CONFIG.history.maxItemsPerEntry;
      const recorded = facade.record(run(max + 10))!;
      expect(recorded.items.length).toBe(max);
      expect(recorded.itemsTruncated).toBe(true);
    });

    it('removes and clears entries', async () => {
      const a = facade.record(run(1))!;
      facade.record(run(2));
      facade.remove(a.id);
      expect(facade.entries().map((e) => e.total)).toEqual([2]);
      facade.clear();
      await flush();
      expect(facade.isEmpty()).toBe(true);
      expect(mock.history.data.has('vini')).toBe(false);
    });

    it('loads entries of the signed-in user and empties on logout', async () => {
      TestBed.resetTestingModule();
      const fresh = createLastFmMock();
      await fresh.history.save('vini', [entry('stored')]);
      TestBed.configureTestingModule({ providers: [...provideTestDefaults(), provideRouter([{ path: '**', children: [] }]), ...fresh.providers] });
      const auth = TestBed.inject(AuthFacade);
      const history = TestBed.inject(HistoryFacade);
      await auth.init();
      TestBed.tick();
      expect(history.loading()).toBe(true);
      await history.whenLoaded();
      expect(history.loading()).toBe(false);
      expect(history.entries()[0]!.id).toBe('stored');
      await auth.logout();
      TestBed.tick();
      expect(history.isEmpty()).toBe(true);
    });

    it('keeps runs recorded while the stored history is still loading', async () => {
      TestBed.resetTestingModule();
      const fresh = createLastFmMock();
      await fresh.history.save('vini', [entry('stored')]);
      TestBed.configureTestingModule({ providers: [...provideTestDefaults(), provideRouter([{ path: '**', children: [] }]), ...fresh.providers] });
      await TestBed.inject(AuthFacade).init();
      const history = TestBed.inject(HistoryFacade);
      TestBed.tick();
      history.record(run(2));
      await history.whenLoaded();
      expect(history.entries().map((e) => e.id)).toEqual(['id-1', 'stored']);
      await flush();
      expect((await fresh.history.load('vini')).length).toBe(2);
    });

    it('logs instead of throwing when persistence fails', async () => {
      jest.spyOn(mock.history, 'save').mockRejectedValue(new Error('quota'));
      jest.spyOn(mock.history, 'clear').mockRejectedValue(new Error('quota'));
      expect(facade.record(run(1))).not.toBeNull();
      facade.clear();
      await flush();
      expect(facade.isEmpty()).toBe(true);
    });

    it('ignores writes when nobody is signed in', async () => {
      await TestBed.inject(AuthFacade).logout();
      expect(facade.record(run(1))).toBeNull();
      facade.remove('x');
      facade.clear();
      expect(facade.isEmpty()).toBe(true);
    });
  });

  describe('LocalStorageHistoryRepository', () => {
    let repo: LocalStorageHistoryRepository;

    beforeEach(() => {
      TestBed.configureTestingModule({ providers: [...provideTestDefaults({ storage: new MemoryStore() })] });
      repo = TestBed.inject(LocalStorageHistoryRepository);
    });

    it('stores entries per user (case-insensitive)', async () => {
      await repo.save('Vini', [entry('a')]);
      expect((await repo.load('vini')).map((e) => e.id)).toEqual(['a']);
      expect(await repo.load('other')).toEqual([]);
      await repo.clear('VINI');
      expect(await repo.load('vini')).toEqual([]);
    });

    it('drops the oldest entries until the data fits the quota', async () => {
      const storage = TestBed.inject(StorageService);
      const write = jest.spyOn(storage, 'write').mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValueOnce(true);
      await repo.save('vini', [entry('1'), entry('2'), entry('3'), entry('4')]);
      expect(write.mock.calls.at(-1)?.[2]).toEqual([entry('1')]);
    });
  });

  describe('IndexedDbHistoryRepository', () => {
    function setup(factory: IDBFactory | null, storage = new MemoryStore()): IndexedDbHistoryRepository {
      TestBed.configureTestingModule({ providers: [...provideTestDefaults({ storage }), { provide: INDEXED_DB, useValue: factory }] });
      return TestBed.inject(IndexedDbHistoryRepository);
    }

    it('round-trips entries per user in IndexedDB', async () => {
      const repo = setup(new IDBFactory());
      await repo.save('Vini', [entry('a'), entry('b')]);
      expect((await repo.load('vini')).map((e) => e.id)).toEqual(['a', 'b']);
      expect(await repo.load('someone')).toEqual([]);
      await repo.clear('VINI');
      expect(await repo.load('vini')).toEqual([]);
    });

    it('migrates localStorage history on first read', async () => {
      const storage = new MemoryStore();
      storage.setItem(
        `vini_scrobbler:${legacyHistoryKey('vini')}`,
        JSON.stringify({ v: 1, data: [{ ...entry('legacy'), source: undefined, label: undefined }] }),
      );
      const repo = setup(new IDBFactory(), storage);
      const loaded = await repo.load('vini');
      expect(loaded.map((e) => [e.id, e.source])).toEqual([['legacy', 'manual']]);
      expect(storage.getItem(`vini_scrobbler:${legacyHistoryKey('vini')}`)).toBeNull();
      expect((await repo.load('vini')).map((e) => e.id)).toEqual(['legacy']);
    });

    it('falls back to localStorage when IndexedDB is unavailable', async () => {
      const storage = new MemoryStore();
      const repo = setup(null, storage);
      await repo.save('vini', [entry('x')]);
      expect(storage.getItem(`vini_scrobbler:${legacyHistoryKey('vini')}`)).toContain('"x"');
      expect((await repo.load('vini')).map((e) => e.id)).toEqual(['x']);
      await repo.clear('vini');
      expect(await repo.load('vini')).toEqual([]);
    });

    it('falls back when opening the database fails', async () => {
      const broken = {
        open: () => {
          throw new Error('SecurityError');
        },
      } as unknown as IDBFactory;
      const repo = setup(broken);
      await repo.save('vini', [entry('y')]);
      expect((await repo.load('vini')).map((e) => e.id)).toEqual(['y']);
    });

    it('is the HistoryRepository adapter contract', () => {
      expect(setup(new IDBFactory())).toBeInstanceOf(HistoryRepository);
    });
  });

  describe('models', () => {
    it('validates stored shape and normalises legacy entries', () => {
      expect(isHistoryEntryArray([entry('a')])).toBe(true);
      expect(isHistoryEntryArray([{ id: 1 }])).toBe(false);
      expect(isHistoryEntryArray('x')).toBe(false);
      expect(isHistoryEntryArray([null])).toBe(false);
      const { source: _source, label: _label, ...legacy } = entry('old');
      expect(normalizeEntries([legacy as HistoryEntry])[0]).toEqual(expect.objectContaining({ source: 'manual', label: null }));
    });
  });

  it('fixtures expose a valid user', () => expect(LASTFM_FIXTURES.user.name).toBe('vini'));
});
