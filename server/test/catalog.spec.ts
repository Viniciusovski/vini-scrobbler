import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { CatalogUnavailableError, DeezerClient, normalizeTitle } from '../src/catalog/deezer.client.js';
import { TrackCatalogService } from '../src/catalog/track-catalog.service.js';
import { loadConfig } from '../src/config/env.js';
import { LastFmApiError } from '../src/lastfm/lastfm-error.js';
import { mapRecentTracks } from '../src/lastfm/lastfm.mapper.js';
import type { LastFmService } from '../src/lastfm/lastfm.service.js';
import { createLogger } from '../src/logging/logger.js';
import { FakeDeezer } from './fakes/fake-deezer.js';
import { FakeLastFm } from './fakes/fake-lastfm.js';

const silentLogger = createLogger('error', () => undefined);
const deezerClient = (fake: FakeDeezer): DeezerClient => new DeezerClient({ requestTimeoutMs: 1000, logger: silentLogger, fetchFn: fake.fetch });
const proRequired = (): LastFmApiError => new LastFmApiError(33, 'Pro Required');

describe('DeezerClient', () => {
  it('normalises titles for matching', () => {
    assert.equal(normalizeTitle('Nothing Else Matters (Remastered 2021)'), 'nothing else matters');
    assert.equal(normalizeTitle('Sigur Rós - Live'), 'sigur ros');
    assert.equal(normalizeTitle('...And Justice for All'), 'and justice for all');
  });

  it('suggests distinct tracks from the catalogue', async () => {
    const suggestions = await deezerClient(new FakeDeezer()).searchTracks('nothing else', 8);
    assert.deepEqual(
      suggestions.map((s) => [s.artist, s.track, s.source]),
      [
        ['Metallica', 'Nothing Else Matters', 'deezer'],
        ['Apocalyptica', 'Nothing Else Matters', 'deezer'],
      ],
    );
  });

  it('finds the exact track with duration, album and cover', async () => {
    const info = await deezerClient(new FakeDeezer()).getTrackInfo('metallica', 'Nothing Else Matters');
    assert.deepEqual(info, {
      source: 'deezer',
      artist: 'Metallica',
      track: 'Nothing Else Matters',
      album: 'Metallica (Remastered 2021)',
      albumArtist: 'Metallica',
      durationSeconds: 389,
      imageUrl: 'https://e-cdns-images.dzcdn.net/b.jpg',
    });
    assert.equal(await deezerClient(new FakeDeezer()).getTrackInfo('Slayer', 'Nothing Else Matters'), null);
  });

  it('maps quota and network failures to CatalogUnavailableError', async () => {
    const fake = new FakeDeezer();
    fake.failWith = 'quota';
    await assert.rejects(deezerClient(fake).searchTracks('x', 5), CatalogUnavailableError);
    fake.failWith = 'network';
    await assert.rejects(deezerClient(fake).searchTracks('x', 5), CatalogUnavailableError);
  });
});

describe('TrackCatalogService', () => {
  function lastfmStub(behaviour: () => Promise<unknown>): LastFmService & { calls: number } {
    const stub = {
      calls: 0,
      searchTracks: () => {
        stub.calls++;
        return behaviour();
      },
      getTrackInfo: () => {
        stub.calls++;
        return behaviour();
      },
    };
    return stub as unknown as LastFmService & { calls: number };
  }

  it('prefers Last.fm when it answers', async () => {
    const lastfm = lastfmStub(async () => [{ source: 'lastfm', artist: 'A', track: 'T', listeners: 1, imageUrl: null }]);
    const service = new TrackCatalogService(lastfm, deezerClient(new FakeDeezer()), silentLogger);
    assert.equal((await service.searchTracks('t', 5))[0]!.source, 'lastfm');
  });

  it('falls back to Deezer on "Pro Required" and skips Last.fm for a while', async () => {
    let now = 0;
    const lastfm = lastfmStub(async () => Promise.reject(proRequired()));
    const service = new TrackCatalogService(lastfm, deezerClient(new FakeDeezer()), silentLogger, () => now);
    assert.equal((await service.searchTracks('nothing', 5))[0]!.source, 'deezer');
    assert.equal((await service.getTrackInfo('Metallica', 'Nothing Else Matters'))?.durationSeconds, 389);
    assert.equal(lastfm.calls, 1);
    now += 7 * 60 * 60 * 1000;
    await service.searchTracks('nothing', 5);
    assert.equal(lastfm.calls, 2, 'Last.fm is retried after the pause');
  });

  it('propagates other Last.fm errors', async () => {
    const service = new TrackCatalogService(
      lastfmStub(async () => Promise.reject(new LastFmApiError(11, 'offline'))),
      deezerClient(new FakeDeezer()),
      silentLogger,
    );
    await assert.rejects(service.searchTracks('x', 5), (e: LastFmApiError) => e.code === 11);
  });
});

describe('mapRecentTracks', () => {
  it('handles now playing, single objects and missing albums', () => {
    const page = mapRecentTracks({
      recenttracks: {
        track: { name: 'One', artist: { '#text': 'Metallica' }, album: { '#text': '' }, date: { uts: '100' } },
        '@attr': { page: '2', totalPages: '3', total: '101' },
      },
    });
    assert.deepEqual(page, {
      items: [{ artist: 'Metallica', track: 'One', album: null, timestamp: 100, nowPlaying: false, imageUrl: null, url: null }],
      page: 2,
      totalPages: 3,
      total: 101,
    });
    assert.deepEqual(mapRecentTracks({ recenttracks: { track: [] } }), { items: [], page: 1, totalPages: 1, total: 0 });
  });
});

describe('BFF catalog and recent scrobbles routes', () => {
  let lastfm: FakeLastFm;
  let deezer: FakeDeezer;
  let server: Server;
  let baseUrl: string;

  before(async () => {
    lastfm = new FakeLastFm();
    deezer = new FakeDeezer();
    const config = loadConfig({
      LASTFM_API_KEY: lastfm.apiKey,
      LASTFM_SHARED_SECRET: lastfm.sharedSecret,
      APP_BASE_URL: 'http://app.test',
      LASTFM_MAX_RPS: '1000',
    });
    const fetchFn: typeof fetch = (input, init) => (String(input).includes('deezer') ? deezer.fetch(input, init) : lastfm.fetch(input, init));
    server = createApp({ config, logger: silentLogger, fetchFn, lastfmRetryBaseDelayMs: 1 }).listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  async function login(): Promise<string> {
    const start = await fetch(`${baseUrl}/api/auth/login`, { redirect: 'manual' });
    const stateCookie = start.headers.getSetCookie()[0]!.split(';')[0]!;
    const state = new URL(new URL(start.headers.get('location')!).searchParams.get('cb')!).searchParams.get('state');
    const cb = await fetch(`${baseUrl}/api/auth/callback?state=${state}&token=good-token`, { redirect: 'manual', headers: { Cookie: stateCookie } });
    return cb.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .find((c) => c.startsWith('vs_session='))!;
  }

  it('returns the listening history of the signed-in user', async () => {
    const session = await login();
    const res = await fetch(`${baseUrl}/api/scrobbles/recent?page=2&limit=20`, { headers: { Cookie: session } });
    const body = (await res.json()) as { items: { nowPlaying: boolean; timestamp: number | null }[]; total: number; page: number };
    assert.equal(res.status, 200);
    assert.equal(body.total, 340);
    assert.equal(body.page, 2);
    assert.deepEqual(
      body.items.map((i) => [i.nowPlaying, i.timestamp]),
      [
        [true, null],
        [false, 1_736_000_000],
      ],
    );
    const call = lastfm.calls.at(-1)!;
    assert.deepEqual([call.params['method'], call.params['user'], call.params['page'], call.params['limit']], ['user.getRecentTracks', 'vini', '2', '20']);
    assert.equal((await fetch(`${baseUrl}/api/scrobbles/recent`)).status, 401);
  });

  it('answers 403 lastfm_pro-required, without retrying, when Last.fm demands Pro', async () => {
    const session = await login();
    lastfm.respondOnce('user.getRecentTracks', () => ({ status: 403, body: { error: 33, message: 'Pro Required' } }));
    const callsBefore = lastfm.calls.length;
    const res = await fetch(`${baseUrl}/api/scrobbles/recent`, { headers: { Cookie: session } });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: { code: string; retryable: boolean; lastfmCode: number } };
    assert.deepEqual([body.error.code, body.error.retryable, body.error.lastfmCode], ['lastfm_pro-required', false, 33]);
    assert.equal(lastfm.calls.length - callsBefore, 1);
  });

  it('serves suggestions from Deezer when Last.fm requires Pro', async () => {
    const session = await login();
    lastfm.respondOnce('track.search', () => ({ status: 403, body: { error: 33, message: 'Pro Required' } }));
    const search = (await (await fetch(`${baseUrl}/api/tracks/search?q=nothing`, { headers: { Cookie: session } })).json()) as { source: string }[];
    assert.equal(search[0]!.source, 'deezer');
    const info = (await (
      await fetch(`${baseUrl}/api/tracks/info?artist=Metallica&track=Nothing%20Else%20Matters`, { headers: { Cookie: session } })
    ).json()) as {
      source: string;
      durationSeconds: number;
    };
    assert.deepEqual([info.source, info.durationSeconds], ['deezer', 389]);
    deezer.failWith = 'quota';
    const down = await fetch(`${baseUrl}/api/tracks/search?q=other`, { headers: { Cookie: session } });
    assert.equal(down.status, 503);
    assert.equal(((await down.json()) as { error: { code: string } }).error.code, 'catalog_unavailable');
    deezer.failWith = null;
  });
});
