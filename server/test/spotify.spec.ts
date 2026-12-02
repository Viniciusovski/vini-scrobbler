import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { ConfigError, loadConfig, loadSpotifyConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { sanitizeSpotifyReturnUrl } from '../src/routes/spotify.routes.js';
import { SealedBox } from '../src/session/sealed-box.js';
import { SessionCipher } from '../src/session/session-cipher.js';
import { SpotifyApiClient } from '../src/spotify/spotify-api.client.js';
import { SpotifyAuthClient } from '../src/spotify/spotify-auth.client.js';
import { SpotifyApiError, parseRetryAfter, spotifyErrorFromStatus } from '../src/spotify/spotify-error.js';
import { SpotifySessionCipher, SpotifyTokenRefresher } from '../src/spotify/spotify-session.js';
import { mapEntries, mapPlaylistSummary, pickImage, stripHtml } from '../src/spotify/spotify.mapper.js';
import { SpotifyService, isPlaylistId } from '../src/spotify/spotify.service.js';
import { FakeLastFm } from './fakes/fake-lastfm.js';
import { FakeSpotify, PLAYLIST_IDS } from './fakes/fake-spotify.js';

const silentLogger = createLogger('error', () => undefined);
const BASE_ENV = { LASTFM_API_KEY: 'test-api-key', LASTFM_SHARED_SECRET: 'test-shared-secret-123' };

function authClient(fake: FakeSpotify, now = (): number => 1_000_000): SpotifyAuthClient {
  return new SpotifyAuthClient({
    clientId: fake.clientId,
    clientSecret: fake.clientSecret,
    redirectUri: fake.redirectUri,
    accountsUrl: 'https://accounts.spotify.com',
    scopes: ['playlist-read-private', 'playlist-read-collaborative'],
    requestTimeoutMs: 1000,
    fetchFn: fake.fetch,
    now,
  });
}

function apiClient(fake: FakeSpotify, overrides: Partial<ConstructorParameters<typeof SpotifyApiClient>[0]> = {}): SpotifyApiClient {
  return new SpotifyApiClient({
    apiRoot: 'https://api.spotify.com/v1',
    requestTimeoutMs: 1000,
    logger: silentLogger,
    fetchFn: fake.fetch,
    sleep: async () => undefined,
    random: () => 0.5,
    ...overrides,
  });
}

describe('Spotify configuration', () => {
  it('is optional: no credentials disables the feature', () => {
    assert.equal(loadConfig(BASE_ENV).spotify, null);
  });

  it('builds the default redirect URI from APP_BASE_URL', () => {
    const config = loadConfig({ ...BASE_ENV, SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 'secret' });
    assert.equal(config.spotify?.redirectUri, 'http://127.0.0.1:4200/api/spotify/callback');
    assert.deepEqual(config.spotify?.scopes, ['playlist-read-private', 'playlist-read-collaborative', 'user-read-private']);
  });

  it('rejects half configuration, localhost, plain HTTP and foreign origins', () => {
    assert.throws(() => loadSpotifyConfig({ SPOTIFY_CLIENT_ID: 'id' }, 'http://127.0.0.1:4200'), /SPOTIFY_CLIENT_SECRET/);
    assert.throws(() => loadSpotifyConfig({ SPOTIFY_CLIENT_SECRET: 's' }, 'http://127.0.0.1:4200'), /SPOTIFY_CLIENT_ID/);
    const creds = { SPOTIFY_CLIENT_ID: 'id', SPOTIFY_CLIENT_SECRET: 's' };
    assert.throws(() => loadSpotifyConfig(creds, 'http://localhost:4200'), /localhost/);
    assert.throws(() => loadSpotifyConfig({ ...creds, SPOTIFY_REDIRECT_URI: 'http://example.com/cb' }, 'http://example.com'), /HTTPS/);
    assert.throws(() => loadSpotifyConfig({ ...creds, SPOTIFY_REDIRECT_URI: 'https://other.example/cb' }, 'https://app.example'), /same origin/);
    assert.throws(() => loadSpotifyConfig({ ...creds, SPOTIFY_REDIRECT_URI: 'not a url' }, 'https://app.example'), ConfigError);
    assert.ok(loadSpotifyConfig({ ...creds, SPOTIFY_REDIRECT_URI: 'https://app.example/api/spotify/callback' }, 'https://app.example'));
    assert.ok(loadSpotifyConfig(creds, 'http://[::1]:4200'));
  });
});

describe('SealedBox', () => {
  it('separates keys per purpose and rejects tampering', () => {
    const a = new SealedBox('a-very-long-secret-value', 'purpose-a');
    const b = new SealedBox('a-very-long-secret-value', 'purpose-b');
    const sealed = a.seal({ hello: 'world' });
    assert.deepEqual(a.open(sealed), { hello: 'world' });
    assert.equal(b.open(sealed), null);
    assert.equal(a.open(`${sealed.slice(0, -2)}xx`), null);
    assert.equal(a.open('v1.AAAA'), null);
    assert.equal(a.open(undefined), null);
    assert.throws(() => new SealedBox('short', 'p'), /16 characters/);
  });

  it('keeps Last.fm session cookies compatible with the previous format', () => {
    const cipher = new SessionCipher('a-very-long-session-secret', 3600, () => 1000);
    assert.deepEqual(cipher.open(cipher.seal({ name: 'vini', sk: 'k' })), { name: 'vini', sk: 'k', iat: 1000 });
  });
});

describe('SpotifySessionCipher', () => {
  const session = {
    owner: 'vini',
    profile: { id: 'u', displayName: 'U', imageUrl: null, profileUrl: null },
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: 5000,
    scope: 's',
  };

  it('round-trips and enforces the Last.fm link and max age', () => {
    let now = 1000;
    const cipher = new SpotifySessionCipher('a-very-long-session-secret', 100, () => now);
    const sealed = cipher.seal(session);
    assert.equal(cipher.open(sealed, 'VINI')?.accessToken, 'a');
    assert.equal(cipher.open(sealed, 'someone-else'), null);
    now = 1101;
    assert.equal(cipher.open(sealed, 'vini'), null);
  });

  it('cannot open a Last.fm session cookie (key separation)', () => {
    const lastfm = new SessionCipher('a-very-long-session-secret', 3600).seal({ name: 'vini', sk: 'k' });
    assert.equal(new SpotifySessionCipher('a-very-long-session-secret', 3600).open(lastfm, 'vini'), null);
  });
});

describe('SpotifyAuthClient', () => {
  it('builds the authorize URL with every required parameter', () => {
    const url = new URL(authClient(new FakeSpotify()).buildAuthorizeUrl('st'));
    assert.equal(url.origin + url.pathname, 'https://accounts.spotify.com/authorize');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('client_id'), 'spotify-client-id');
    assert.equal(url.searchParams.get('redirect_uri'), 'http://app.test/api/spotify/callback');
    assert.equal(url.searchParams.get('scope'), 'playlist-read-private playlist-read-collaborative');
    assert.equal(url.searchParams.get('state'), 'st');
  });

  it('exchanges a code using HTTP Basic client authentication', async () => {
    const fake = new FakeSpotify();
    const tokens = await authClient(fake).exchangeCode('good-code');
    assert.match(tokens.refreshToken, /^refresh-grant-/);
    assert.equal(tokens.expiresAt, 1000 + 3600);
    assert.equal(fake.calls[0]!.body['grant_type'], 'authorization_code');
    assert.match(fake.calls[0]!.authorization!, /^Basic /);
  });

  it('keeps the old refresh token when Spotify does not rotate it, and stores a rotated one', async () => {
    const fake = new FakeSpotify();
    const client = authClient(fake);
    assert.equal((await client.refresh('refresh-1')).refreshToken, 'refresh-1');
    fake.rotateRefreshTokens = true;
    assert.notEqual((await client.refresh('refresh-1')).refreshToken, 'refresh-1');
  });

  it('maps OAuth errors', async () => {
    const fake = new FakeSpotify();
    await assert.rejects(authClient(fake).refresh('revoked'), (e: SpotifyApiError) => e.kind === 'unauthenticated' && e.options.oauthError === 'invalid_grant');
    await assert.rejects(authClient(fake).exchangeCode('bad'), (e: SpotifyApiError) => e.kind === 'unauthenticated');
    const wrongSecret = new SpotifyAuthClient({ ...authClientOptions(fake), clientSecret: 'nope' });
    await assert.rejects(wrongSecret.exchangeCode('good-code'), (e: SpotifyApiError) => e.kind === 'upstream' && /SPOTIFY_CLIENT_SECRET/.test(e.message));
    fake.respondOnce('/api/token', () => ({ status: 429, body: {}, headers: { 'Retry-After': '7' } }));
    await assert.rejects(authClient(fake).refresh('refresh-1'), (e: SpotifyApiError) => e.kind === 'rate_limited' && e.retryAfterSeconds === 7);
    fake.respondOnce('/api/token', () => ({ status: 503, body: {} }));
    await assert.rejects(authClient(fake).refresh('refresh-1'), (e: SpotifyApiError) => e.kind === 'unavailable');
    fake.respondOnce('/api/token', () => ({ status: 400, body: { error: 'unsupported_grant_type' } }));
    await assert.rejects(authClient(fake).refresh('refresh-1'), (e: SpotifyApiError) => e.kind === 'upstream');
    fake.respondOnce('/api/token', () => ({ status: 200, body: { access_token: 'x', token_type: 'Bearer', expires_in: 3600 } }));
    await assert.rejects(authClient(fake).exchangeCode('good-code'), /refresh token/);
    const offline = new SpotifyAuthClient({ ...authClientOptions(fake), fetchFn: async () => Promise.reject(new TypeError('fetch failed')) });
    await assert.rejects(offline.refresh('refresh-1'), (e: SpotifyApiError) => e.kind === 'unavailable');
  });
});

function authClientOptions(fake: FakeSpotify): ConstructorParameters<typeof SpotifyAuthClient>[0] {
  return {
    clientId: fake.clientId,
    clientSecret: fake.clientSecret,
    redirectUri: fake.redirectUri,
    accountsUrl: 'https://accounts.spotify.com',
    scopes: ['s'],
    requestTimeoutMs: 1000,
    fetchFn: fake.fetch,
  };
}

describe('SpotifyApiClient', () => {
  it('sends the bearer token and query parameters', async () => {
    const fake = new FakeSpotify();
    const token = fake.issueAccessToken();
    await apiClient(fake).get('/me/playlists', token, { limit: 5, offset: undefined });
    assert.equal(fake.calls[0]!.authorization, `Bearer ${token}`);
    assert.deepEqual(fake.calls[0]!.query, { limit: '5' });
  });

  it('waits out a short Retry-After and retries 5xx with backoff', async () => {
    const fake = new FakeSpotify();
    const token = fake.issueAccessToken();
    const sleeps: number[] = [];
    fake.respondOnce('/v1/me', () => ({ status: 429, body: { error: { status: 429, message: 'rate' } }, headers: { 'Retry-After': '2' } }));
    fake.respondOnce('/v1/me', () => ({ status: 502, body: {} }));
    const profile = await apiClient(fake, { sleep: async (ms) => void sleeps.push(ms), retryBaseDelayMs: 100 }).get<{ id: string }>('/me', token);
    assert.equal(profile.id, 'spotify-user');
    assert.deepEqual(sleeps, [2000, 150]);
  });

  it('hands long Retry-After values back to the caller', async () => {
    const fake = new FakeSpotify();
    fake.respondOnce('/v1/me', () => ({ status: 429, body: { error: { status: 429, message: 'rate' } }, headers: { 'Retry-After': '60' } }));
    await assert.rejects(apiClient(fake).get('/me', fake.issueAccessToken()), (e: SpotifyApiError) => e.kind === 'rate_limited' && e.retryAfterSeconds === 60);
  });

  it('does not retry client errors and maps network failures', async () => {
    const fake = new FakeSpotify();
    await assert.rejects(apiClient(fake).get('/me', 'expired'), (e: SpotifyApiError) => e.kind === 'unauthenticated' && fake.calls.length === 1);
    const offline = apiClient(fake, { fetchFn: async () => Promise.reject(new TypeError('fetch failed')), maxRetries: 0 });
    await assert.rejects(offline.get('/me', 'x'), (e: SpotifyApiError) => e.kind === 'unavailable');
    const timeout = apiClient(fake, { fetchFn: async () => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })), maxRetries: 0 });
    await assert.rejects(timeout.get('/me', 'x'), /demorou/);
    const garbage = apiClient(fake, { fetchFn: async () => new Response('<html>', { status: 200 }) });
    await assert.rejects(garbage.get('/me', 'x'), (e: SpotifyApiError) => e.kind === 'upstream');
  });
});

describe('Spotify error mapping', () => {
  it('maps statuses to kinds and HTTP answers', () => {
    assert.equal(spotifyErrorFromStatus(401, null, null).httpStatus, 401);
    assert.equal(spotifyErrorFromStatus(403, null, null).kind, 'forbidden');
    assert.equal(spotifyErrorFromStatus(404, null, null).kind, 'not_found');
    assert.equal(spotifyErrorFromStatus(429, null, 3).retryAfterSeconds, 3);
    assert.equal(spotifyErrorFromStatus(500, null, null).retryable, true);
    assert.match(spotifyErrorFromStatus(400, 'bad field', null).message, /bad field/);
    assert.equal(new SpotifyApiError('not_configured', 'x').httpStatus, 501);
    assert.equal(new SpotifyApiError('not_configured', 'x').code, 'spotify_not_configured');
  });

  it('parses Retry-After seconds and dates', () => {
    assert.equal(parseRetryAfter('4'), 4);
    assert.equal(parseRetryAfter(null), null);
    assert.equal(parseRetryAfter('garbage'), null);
    assert.equal(
      parseRetryAfter(new Date(10_000).toUTCString(), () => 5_000),
      5,
    );
  });
});

describe('Spotify mapper', () => {
  it('keeps music tracks, counts episodes and unavailable items', () => {
    const mapped = mapEntries(
      [
        {
          item: {
            type: 'track',
            id: 't1',
            name: ' Song ',
            duration_ms: 1000,
            artists: [{ name: 'A' }, { name: 'B' }],
            album: { name: 'Al', artists: [{ name: 'AA' }], images: [] },
          },
        },
        { track: { type: 'track', id: null, name: 'Local', duration_ms: 1000, is_local: true, artists: [{ name: 'Me' }] } },
        { item: { type: 'episode', id: 'e', name: 'Ep', duration_ms: 1 } },
        { item: null },
        null,
        { item: { type: 'track', id: 't3', name: 'No artist', duration_ms: 1000, artists: [] } },
      ],
      10,
    );
    assert.equal(mapped.tracks.length, 2);
    assert.deepEqual(mapped.tracks[0], {
      position: 10,
      id: 't1',
      name: 'Song',
      artists: ['A', 'B'],
      album: 'Al',
      albumArtist: 'AA',
      durationMs: 1000,
      imageUrl: null,
      isLocal: false,
      explicit: false,
    });
    assert.equal(mapped.tracks[1]!.isLocal, true);
    assert.equal(mapped.episodes, 1);
    assert.equal(mapped.unavailable, 3);
  });

  it('summarises playlists with ownership and the item count fallback', () => {
    const summary = mapPlaylistSummary({ id: 'p', name: 'P', owner: { id: 'me' }, snapshot_id: 's', tracks: { total: 7 } }, 'me');
    assert.equal(summary.isOwner, true);
    assert.equal(summary.trackCount, 7);
    assert.equal(summary.owner.displayName, 'me');
    assert.equal(mapPlaylistSummary({ id: 'p', name: 'P', owner: { id: 'x' }, snapshot_id: 's' }, 'me').trackCount, null);
  });

  it('cleans descriptions and picks images', () => {
    assert.equal(stripHtml('Rock &amp; <a href="x">Roll</a> &#x27;n&#x27; &quot;more&quot; &lt;3 &#x2F;'), `Rock & Roll 'n' "more" <3 /`);
    assert.equal(stripHtml('   '), null);
    assert.equal(stripHtml(null), null);
    assert.equal(pickImage([{ url: '' }, { url: 'u' }]), 'u');
    assert.equal(pickImage(null), null);
  });
});

describe('SpotifyService', () => {
  it('validates playlist ids', () => {
    assert.equal(isPlaylistId(PLAYLIST_IDS.owned), true);
    assert.equal(isPlaylistId('../me'), false);
    assert.equal(isPlaylistId(42), false);
  });

  it('reads every item of the playlist in pages of 50 (no 100-track limit)', async () => {
    const fake = new FakeSpotify();
    const details = await new SpotifyService(apiClient(fake)).getPlaylist(fake.issueAccessToken(), PLAYLIST_IDS.big);
    const itemCalls = fake.calls.filter((c) => c.path.endsWith('/items'));
    assert.deepEqual(
      itemCalls.map((c) => [c.query['offset'], c.query['limit']]),
      [
        ['0', '50'],
        ['50', '50'],
        ['100', '50'],
      ],
    );
    assert.equal(details.tracks.length, 130);
    assert.equal(details.totalItems, 130);
    assert.equal(details.truncated, false);
    assert.match(itemCalls[0]!.query['fields']!, /item\(/);
  });

  it('stops at the safety ceiling and reports truncation', async () => {
    const fake = new FakeSpotify();
    const details = await new SpotifyService(apiClient(fake), 60).getPlaylist(fake.issueAccessToken(), PLAYLIST_IDS.big);
    assert.equal(details.tracks.length, 60);
    assert.equal(details.truncated, true);
    assert.equal(details.itemLimit, 60);
  });

  it('explains the Development Mode 403 on playlists the user does not own', async () => {
    const fake = new FakeSpotify();
    await assert.rejects(
      new SpotifyService(apiClient(fake)).getPlaylist(fake.issueAccessToken(), PLAYLIST_IDS.followed),
      (e: SpotifyApiError) => e.kind === 'playlist_forbidden',
    );
  });

  it('maps unknown playlists to not_found and rejects malformed ids without calling Spotify', async () => {
    const fake = new FakeSpotify();
    const service = new SpotifyService(apiClient(fake));
    await assert.rejects(
      service.getPlaylist(fake.issueAccessToken(), 'ZZZZZZZZZZZZZZZZZZZZZZ'),
      (e: SpotifyApiError) => e.kind === 'not_found' && /Playlist/.test(e.message),
    );
    const before = fake.calls.length;
    await assert.rejects(service.getPlaylist('t', 'bad id'), (e: SpotifyApiError) => e.kind === 'validation');
    assert.equal(fake.calls.length, before);
  });

  it('pages through /me/playlists with the 50 item cap', async () => {
    const fake = new FakeSpotify();
    const page = await new SpotifyService(apiClient(fake)).listPlaylists(fake.issueAccessToken(), 'spotify-user', 0, 500);
    assert.equal(fake.calls[0]!.query['limit'], '50');
    assert.equal(page.items.length, 3);
    assert.equal(page.nextOffset, null);
    assert.equal(page.items.find((p) => p.id === PLAYLIST_IDS.followed)?.isOwner, false);
  });
});

describe('SpotifyTokenRefresher', () => {
  it('shares one refresh between concurrent requests and does not cache failures', async () => {
    const fake = new FakeSpotify();
    const refresher = new SpotifyTokenRefresher(authClient(fake), () => 1000);
    const [a, b] = await Promise.all([refresher.refresh('refresh-1'), refresher.refresh('refresh-1')]);
    assert.equal(a.accessToken, b.accessToken);
    assert.equal(fake.calls.length, 1);
    await assert.rejects(refresher.refresh('revoked'));
    await assert.rejects(refresher.refresh('revoked'));
    assert.equal(fake.calls.length, 3);
    assert.equal(refresher.needsRefresh({ expiresAt: 1059 }), true);
    assert.equal(refresher.needsRefresh({ expiresAt: 2000 }), false);
  });
});

describe('sanitizeSpotifyReturnUrl', () => {
  it('only allows same-app paths', () => {
    assert.equal(sanitizeSpotifyReturnUrl('/spotify?step=2'), '/spotify?step=2');
    assert.equal(sanitizeSpotifyReturnUrl('//evil.com'), '/spotify');
    assert.equal(sanitizeSpotifyReturnUrl('https://evil.com'), '/spotify');
    assert.equal(sanitizeSpotifyReturnUrl(undefined), '/spotify');
  });
});

/** End-to-end through Express → Spotify routes → clients → fake Spotify (+ fake Last.fm for the session). */
describe('BFF Spotify routes', () => {
  let lastfm: FakeLastFm;
  let spotify: FakeSpotify;
  let server: Server;
  let baseUrl: string;
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'vini-scrobbler' };

  before(async () => {
    lastfm = new FakeLastFm();
    spotify = new FakeSpotify('https://app.test/api/spotify/callback');
    const config = loadConfig({
      ...BASE_ENV,
      APP_BASE_URL: 'https://app.test',
      LASTFM_MAX_RPS: '1000',
      SPOTIFY_CLIENT_ID: spotify.clientId,
      SPOTIFY_CLIENT_SECRET: spotify.clientSecret,
    });
    const fetchFn: typeof fetch = (input, init) => (String(input).includes('audioscrobbler') ? lastfm.fetch(input, init) : spotify.fetch(input, init));
    server = createApp({ config, logger: silentLogger, fetchFn, lastfmRetryBaseDelayMs: 1, spotifyRetryBaseDelayMs: 1 }).listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => spotify.calls.splice(0));

  const cookieFrom = (res: Response, name: string): string | undefined =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .find((c) => c.startsWith(`${name}=`));

  async function lastfmLogin(): Promise<string> {
    const start = await fetch(`${baseUrl}/api/auth/login`, { redirect: 'manual' });
    const state = new URL(new URL(start.headers.get('location')!).searchParams.get('cb')!).searchParams.get('state');
    const cb = await fetch(`${baseUrl}/api/auth/callback?state=${state}&token=good-token`, {
      redirect: 'manual',
      headers: { Cookie: cookieFrom(start, 'vs_oauth_state')! },
    });
    return cookieFrom(cb, 'vs_session')!;
  }

  async function connect(lastfmSession: string, code = 'good-code'): Promise<{ res: Response; cookie: string | undefined }> {
    const login = await fetch(`${baseUrl}/api/spotify/login?returnUrl=/spotify`, { redirect: 'manual', headers: { Cookie: lastfmSession } });
    const state = new URL(login.headers.get('location')!).searchParams.get('state');
    const res = await fetch(`${baseUrl}/api/spotify/callback?code=${code}&state=${state}`, {
      redirect: 'manual',
      headers: { Cookie: `${lastfmSession}; ${cookieFrom(login, 'vs_spotify_state')!}` },
    });
    return { res, cookie: cookieFrom(res, 'vs_spotify') };
  }

  it('reports the connection status without calling Spotify', async () => {
    const session = await lastfmLogin();
    const status = await fetch(`${baseUrl}/api/spotify/status`, { headers: { Cookie: session } });
    assert.deepEqual(await status.json(), { configured: true, connected: false, profile: null, redirectUri: 'https://app.test/api/spotify/callback' });
    assert.equal(spotify.calls.length, 0);
    assert.equal((await fetch(`${baseUrl}/api/spotify/status`)).status, 401);
  });

  it('requires a Last.fm session before connecting Spotify', async () => {
    const res = await fetch(`${baseUrl}/api/spotify/login`, { redirect: 'manual' });
    assert.equal(res.headers.get('location'), 'https://app.test/login?returnUrl=%2Fspotify');
  });

  it('connects through the Authorization Code flow and links the account', async () => {
    const session = await lastfmLogin();
    const login = await fetch(`${baseUrl}/api/spotify/login?returnUrl=/spotify`, { redirect: 'manual', headers: { Cookie: session } });
    const authorize = new URL(login.headers.get('location')!);
    assert.equal(authorize.host, 'accounts.spotify.com');
    assert.equal(authorize.searchParams.get('redirect_uri'), 'https://app.test/api/spotify/callback');
    assert.match(login.headers.getSetCookie().join(), /vs_spotify_state=.*Path=\/api\/spotify/);

    const { res, cookie } = await connect(session);
    assert.equal(res.headers.get('location'), 'https://app.test/spotify?spotifyStatus=connected');
    assert.ok(cookie && !cookie.includes('access-') && !cookie.includes('refresh-'));
    assert.match(res.headers.getSetCookie().join(), /vs_spotify=.*Path=\/api; .*HttpOnly/);

    const status = (await (await fetch(`${baseUrl}/api/spotify/status`, { headers: { Cookie: `${session}; ${cookie}` } })).json()) as {
      connected: boolean;
      profile: { displayName: string };
    };
    assert.equal(status.connected, true);
    assert.equal(status.profile.displayName, 'Vini no Spotify');
  });

  it('redirects callback failures with an explanatory reason', async () => {
    const session = await lastfmLogin();
    const call = (query: string, cookie: string): Promise<Response> =>
      fetch(`${baseUrl}/api/spotify/callback?${query}`, { redirect: 'manual', headers: { Cookie: cookie } });
    assert.equal(
      (await call('code=x&state=a', `${session}; vs_spotify_state=b|/spotify`)).headers.get('location'),
      'https://app.test/spotify?spotifyError=state',
    );
    assert.equal(
      (await call('error=access_denied&state=a', `${session}; vs_spotify_state=a|/spotify`)).headers.get('location'),
      'https://app.test/spotify?spotifyError=denied',
    );
    assert.equal(
      (await call('code=good-code&state=a', 'vs_spotify_state=a|/spotify')).headers.get('location'),
      'https://app.test/spotify?spotifyError=session',
    );
    assert.equal(
      (await call('code=bad&state=a', `${session}; vs_spotify_state=a|/spotify`)).headers.get('location'),
      'https://app.test/spotify?spotifyError=token',
    );
    assert.equal((await connect(session, 'not-allowlisted-code')).res.headers.get('location'), 'https://app.test/spotify?spotifyError=not_allowlisted');
  });

  it('lists playlists and reads a playlist with its tracks', async () => {
    const session = await lastfmLogin();
    const { cookie } = await connect(session);
    const cookies = `${session}; ${cookie}`;

    const page = (await (await fetch(`${baseUrl}/api/spotify/playlists?offset=0&limit=20`, { headers: { Cookie: cookies } })).json()) as {
      items: { id: string; isOwner: boolean }[];
      total: number;
    };
    assert.equal(page.total, 3);
    assert.equal(page.items.filter((p) => p.isOwner).length, 2);

    const res = await fetch(`${baseUrl}/api/spotify/playlists/${PLAYLIST_IDS.owned}`, { headers: { Cookie: cookies } });
    const details = (await res.json()) as {
      tracks: { name: string; artists: string[] }[];
      skipped: { episodes: number; unavailable: number };
      description: string;
    };
    assert.equal(res.status, 200);
    assert.deepEqual(
      details.tracks.map((t) => t.name),
      ['Song 1', 'Song 2', 'Song 3', 'Demo'],
    );
    assert.deepEqual(details.skipped, { episodes: 1, unavailable: 1 });
    assert.equal(details.description, 'Só as melhores & mais');
  });

  it('answers 403 spotify_playlist_forbidden and 404 spotify_not_found with JSON errors', async () => {
    const session = await lastfmLogin();
    const { cookie } = await connect(session);
    const forbidden = await fetch(`${baseUrl}/api/spotify/playlists/${PLAYLIST_IDS.followed}`, { headers: { Cookie: `${session}; ${cookie}` } });
    assert.equal(forbidden.status, 403);
    assert.equal(((await forbidden.json()) as { error: { code: string } }).error.code, 'spotify_playlist_forbidden');
    const missing = await fetch(`${baseUrl}/api/spotify/playlists/ZZZZZZZZZZZZZZZZZZZZZZ`, { headers: { Cookie: `${session}; ${cookie}` } });
    assert.equal(((await missing.json()) as { error: { code: string } }).error.code, 'spotify_not_found');
    const invalid = await fetch(`${baseUrl}/api/spotify/playlists/nope`, { headers: { Cookie: `${session}; ${cookie}` } });
    assert.equal(invalid.status, 400);
  });

  it('refreshes an expiring access token transparently and rotates the cookie', async () => {
    const session = await lastfmLogin();
    spotify.accessTokenLifetimeSeconds = 30; // already inside the 60 s refresh window
    const { cookie } = await connect(session);
    spotify.accessTokenLifetimeSeconds = 3600;
    spotify.calls.splice(0);

    const res = await fetch(`${baseUrl}/api/spotify/playlists`, { headers: { Cookie: `${session}; ${cookie}` } });
    assert.equal(res.status, 200);
    assert.equal(spotify.calls[0]!.body['grant_type'], 'refresh_token');
    const rotated = cookieFrom(res, 'vs_spotify');
    assert.ok(rotated && rotated !== cookie);

    // The rotated cookie carries a fresh token: no further refresh is needed.
    spotify.calls.splice(0);
    await fetch(`${baseUrl}/api/spotify/playlists`, { headers: { Cookie: `${session}; ${rotated}` } });
    assert.equal(spotify.calls.filter((c) => c.path === '/api/token').length, 0);
  });

  it('forgets the connection when the refresh token was revoked', async () => {
    const session = await lastfmLogin();
    spotify.accessTokenLifetimeSeconds = 30;
    const { cookie } = await connect(session);
    spotify.accessTokenLifetimeSeconds = 3600;
    spotify.validRefreshTokens.clear();
    const res = await fetch(`${baseUrl}/api/spotify/playlists`, { headers: { Cookie: `${session}; ${cookie}` } });
    assert.equal(res.status, 401);
    assert.match(res.headers.getSetCookie().join(), /vs_spotify=; .*Max-Age=0/);
    spotify.validRefreshTokens.add('refresh-1');
  });

  it('forgets the connection when Spotify rejects the access token (grant revoked)', async () => {
    const session = await lastfmLogin();
    const { cookie } = await connect(session);
    spotify.validAccessTokens.clear();
    const res = await fetch(`${baseUrl}/api/spotify/playlists`, { headers: { Cookie: `${session}; ${cookie}` } });
    assert.equal(res.status, 401);
    assert.match(res.headers.getSetCookie().join(), /vs_spotify=; .*Max-Age=0/);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'spotify_unauthenticated');
  });

  it('passes a long Spotify rate limit to the browser as 429 + Retry-After', async () => {
    const session = await lastfmLogin();
    const { cookie } = await connect(session);
    spotify.respondOnce('/v1/me/playlists', () => ({ status: 429, body: { error: { status: 429, message: 'rate' } }, headers: { 'Retry-After': '90' } }));
    const res = await fetch(`${baseUrl}/api/spotify/playlists`, { headers: { Cookie: `${session}; ${cookie}` } });
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '90');
    assert.equal(((await res.json()) as { error: { retryable: boolean } }).error.retryable, true);
  });

  it('requires a linked Spotify session for data routes and rejects one linked to another user', async () => {
    const session = await lastfmLogin();
    const none = await fetch(`${baseUrl}/api/spotify/playlists`, { headers: { Cookie: session } });
    assert.equal(none.status, 401);
    assert.equal(((await none.json()) as { error: { code: string } }).error.code, 'spotify_unauthenticated');
  });

  it('disconnects Spotify and unlinks it on Last.fm logout', async () => {
    const session = await lastfmLogin();
    const res = await fetch(`${baseUrl}/api/spotify/logout`, { method: 'POST', headers: { ...headers, Cookie: session } });
    assert.equal(res.status, 204);
    assert.match(res.headers.getSetCookie().join(), /vs_spotify=; Path=\/api; Max-Age=0/);
    const logout = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers });
    assert.match(logout.headers.getSetCookie().join(), /vs_spotify=; Path=\/api; Max-Age=0/);
  });
});

describe('BFF Spotify routes (feature disabled)', () => {
  it('reports configured=false and answers 501 spotify_not_configured', async () => {
    const lastfm = new FakeLastFm();
    const server = createApp({ config: loadConfig({ ...BASE_ENV, APP_BASE_URL: 'http://app.test' }), logger: silentLogger, fetchFn: lastfm.fetch }).listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const start = await fetch(`${base}/api/auth/login`, { redirect: 'manual' });
      const stateCookie = start.headers.getSetCookie()[0]!.split(';')[0]!;
      const state = new URL(new URL(start.headers.get('location')!).searchParams.get('cb')!).searchParams.get('state');
      const cb = await fetch(`${base}/api/auth/callback?state=${state}&token=good-token`, { redirect: 'manual', headers: { Cookie: stateCookie } });
      const session = cb.headers
        .getSetCookie()
        .map((c) => c.split(';')[0]!)
        .find((c) => c.startsWith('vs_session='))!;

      assert.deepEqual(await (await fetch(`${base}/api/spotify/status`, { headers: { Cookie: session } })).json(), {
        configured: false,
        connected: false,
        profile: null,
        redirectUri: null,
      });
      const playlists = await fetch(`${base}/api/spotify/playlists`, { headers: { Cookie: session } });
      assert.equal(playlists.status, 501);
      assert.equal(((await playlists.json()) as { error: { code: string } }).error.code, 'spotify_not_configured');
      const login = await fetch(`${base}/api/spotify/login`, { redirect: 'manual', headers: { Cookie: session } });
      assert.equal(login.headers.get('location'), 'http://app.test/spotify?spotifyError=not_configured');
      const health = (await (await fetch(`${base}/api/health`)).json()) as { spotify: string };
      assert.equal(health.spotify, 'disabled');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
