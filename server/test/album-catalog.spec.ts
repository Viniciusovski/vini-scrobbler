import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { CatalogNotFoundError, CatalogUnavailableError, DeezerClient } from '../src/catalog/deezer.client.js';
import { loadConfig } from '../src/config/env.js';
import { RateLimiter } from '../src/lastfm/rate-limiter.js';
import { createLogger } from '../src/logging/logger.js';
import { FakeDeezer } from './fakes/fake-deezer.js';
import { FakeLastFm } from './fakes/fake-lastfm.js';

const silentLogger = createLogger('error', () => undefined);
const client = (fake: FakeDeezer): DeezerClient =>
  new DeezerClient({ requestTimeoutMs: 1000, logger: silentLogger, fetchFn: fake.fetch, rateLimiter: new RateLimiter(1000) });

describe('DeezerClient discography', () => {
  it('searches artists', async () => {
    const artists = await client(new FakeDeezer()).searchArtists('metallica', 10);
    assert.deepEqual(artists[0], { id: '119', name: 'Metallica', imageUrl: 'https://e-cdns-images.dzcdn.net/a.jpg', albumCount: 3, fans: 1000 });
    assert.deepEqual(artists[1], { id: '120', name: 'Metallica Tribute', imageUrl: null, albumCount: 1, fans: null });
  });

  it('pages an artist discography with the next index', async () => {
    const fake = new FakeDeezer();
    const first = await client(fake).getArtistAlbums('119', 0, 2);
    assert.equal(first.total, 3);
    assert.equal(first.nextIndex, 2);
    assert.deepEqual(first.items[0], {
      id: '301',
      title: 'Master Of Puppets (Remastered)',
      artist: '',
      imageUrl: 'https://e-cdns-images.dzcdn.net/301.jpg',
      releaseDate: '1986-03-03',
      recordType: 'album',
      trackCount: 2,
    });
    const last = await client(fake).getArtistAlbums('119', 2, 2);
    assert.equal(last.items[0]!.recordType, 'single');
    assert.equal(last.nextIndex, null);
    assert.ok(fake.paths.includes('/artist/119/albums?index=2&limit=2'));
  });

  it('searches albums', async () => {
    const albums = await client(new FakeDeezer()).searchAlbums('master of puppets', 10);
    assert.deepEqual(
      albums.map((a) => [a.id, a.artist]),
      [
        ['301', 'Metallica'],
        ['302', 'Metallica'],
      ],
    );
  });

  it('reads every track of an album across pages and skips unplayable ones', async () => {
    const fake = new FakeDeezer();
    const box = await client(fake).getAlbum('302');
    assert.equal(box.tracks.length, 130);
    assert.deepEqual(box.tracks[129], { position: 129, number: 65, disc: 2, title: 'Track 130', artist: 'Metallica', durationSeconds: 329 });
    assert.equal(box.tracks[0]!.artist, 'Metallica feat. Guest');
    assert.equal(box.imageUrl, 'https://e-cdns-images.dzcdn.net/big.jpg');
    assert.equal(box.externalUrl, 'https://www.deezer.com/album/302');
    assert.equal(box.durationSeconds, 3285);
    assert.deepEqual(
      fake.paths.filter((p) => p.startsWith('/album/302/tracks')),
      ['/album/302/tracks?index=0&limit=100', '/album/302/tracks?index=100&limit=100'],
    );

    const short = await client(new FakeDeezer()).getAlbum('301');
    assert.deepEqual(
      short.tracks.map((t) => t.title),
      ['Track 1'],
      'tracks with duration 0 are not scrobblable',
    );
  });

  it('maps "no data" to CatalogNotFoundError and quota/network to CatalogUnavailableError', async () => {
    await assert.rejects(client(new FakeDeezer()).getAlbum('999'), CatalogNotFoundError);
    await assert.rejects(client(new FakeDeezer()).getArtistAlbums('1', 0, 10), CatalogNotFoundError);
    const quota = new FakeDeezer();
    quota.failWith = 'quota';
    await assert.rejects(client(quota).searchArtists('x', 5), CatalogUnavailableError);
    const offline = new FakeDeezer();
    offline.failWith = 'network';
    await assert.rejects(client(offline).searchAlbums('x', 5), CatalogUnavailableError);
  });
});

describe('BFF /api/catalog routes', () => {
  let lastfm: FakeLastFm;
  let deezer: FakeDeezer;
  let server: Server;
  let baseUrl: string;
  let session: string;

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
    server = createApp({ config, logger: silentLogger, fetchFn }).listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const start = await fetch(`${baseUrl}/api/auth/login`, { redirect: 'manual' });
    const stateCookie = start.headers.getSetCookie()[0]!.split(';')[0]!;
    const state = new URL(new URL(start.headers.get('location')!).searchParams.get('cb')!).searchParams.get('state');
    const cb = await fetch(`${baseUrl}/api/auth/callback?state=${state}&token=good-token`, { redirect: 'manual', headers: { Cookie: stateCookie } });
    session = cb.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .find((c) => c.startsWith('vs_session='))!;
  });

  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const get = (path: string, cookie = session): Promise<Response> => fetch(`${baseUrl}/api/catalog${path}`, { headers: { Cookie: cookie } });

  it('requires a Last.fm session', async () => {
    assert.equal((await get('/artists?q=metallica', '')).status, 401);
  });

  it('serves artists, discographies, album search and album details', async () => {
    const artists = (await (await get('/artists?q=metallica')).json()) as { id: string }[];
    assert.equal(artists[0]!.id, '119');

    const page = (await (await get('/artists/119/albums?index=0&limit=2')).json()) as { items: unknown[]; nextIndex: number };
    assert.deepEqual([page.items.length, page.nextIndex], [2, 2]);

    const albums = (await (await get('/albums?q=puppets')).json()) as unknown[];
    assert.equal(albums.length, 2);

    const res = await get('/albums/302');
    assert.equal(res.headers.get('cache-control'), 'private, max-age=3600');
    assert.equal(((await res.json()) as { tracks: unknown[] }).tracks.length, 130);
  });

  it('validates input and maps catalogue errors', async () => {
    assert.equal((await get('/albums/abc')).status, 400);
    assert.equal((await get('/artists/1;drop/albums')).status, 400);
    assert.equal((await get('/artists')).status, 400);
    const missing = await get('/albums/999');
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as { error: { code: string } }).error.code, 'catalog_not_found');
    deezer.failWith = 'quota';
    const down = await get('/albums?q=x');
    assert.equal(down.status, 503);
    deezer.failWith = null;
  });
});
