import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { FakeLastFm } from './fakes/fake-lastfm.js';

/** End-to-end through Express → LastFmService → LastFmClient → fake Last.fm. */
describe('BFF HTTP API', () => {
  let fake: FakeLastFm;
  let server: Server;
  let baseUrl: string;

  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'vini-scrobbler' };

  before(async () => {
    fake = new FakeLastFm();
    const config = loadConfig({
      LASTFM_API_KEY: fake.apiKey,
      LASTFM_SHARED_SECRET: fake.sharedSecret,
      APP_BASE_URL: 'http://app.test',
      LASTFM_MAX_RPS: '1000',
    });
    const app = createApp({ config, logger: createLogger('error', () => undefined), fetchFn: fake.fetch, lastfmRetryBaseDelayMs: 1 });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => fake.calls.splice(0));

  const cookieFrom = (res: Response, name: string): string | undefined =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .find((c) => c.startsWith(`${name}=`));

  async function login(): Promise<string> {
    const start = await fetch(`${baseUrl}/api/auth/login?returnUrl=/history`, { redirect: 'manual' });
    const stateCookie = cookieFrom(start, 'vs_oauth_state')!;
    const cb = new URL(new URL(start.headers.get('location')!).searchParams.get('cb')!);
    const callback = await fetch(`${baseUrl}/api/auth/callback?state=${cb.searchParams.get('state')}&token=good-token`, {
      redirect: 'manual',
      headers: { Cookie: stateCookie },
    });
    assert.equal(callback.headers.get('location'), 'http://app.test/history');
    return cookieFrom(callback, 'vs_session')!;
  }

  it('redirects to the Last.fm consent page with api_key and callback', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    const location = new URL(res.headers.get('location')!);
    assert.equal(location.origin + location.pathname, 'https://www.last.fm/api/auth/');
    assert.equal(location.searchParams.get('api_key'), fake.apiKey);
    assert.match(location.searchParams.get('cb')!, /^http:\/\/app\.test\/api\/auth\/callback\?state=/);
    assert.ok(cookieFrom(res, 'vs_oauth_state'));
  });

  it('completes the web-auth flow and exposes the profile, never the session key', async () => {
    const session = await login();
    assert.ok(session.length > 20);
    const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: session } });
    const body = (await me.json()) as Record<string, unknown>;
    assert.equal(body['name'], 'vini');
    assert.equal(body['playCount'], 1234);
    assert.ok(!JSON.stringify(body).includes('session-key-abc'));
    assert.ok(!session.includes('session-key-abc'));
  });

  it('rejects callbacks with a wrong state or a denied token', async () => {
    const res = await fetch(`${baseUrl}/api/auth/callback?state=x&token=good-token`, { redirect: 'manual', headers: { Cookie: 'vs_oauth_state=y|/' } });
    assert.equal(res.headers.get('location'), 'http://app.test/login?authError=state');
    const denied = await fetch(`${baseUrl}/api/auth/callback?state=x`, { redirect: 'manual' });
    assert.equal(denied.headers.get('location'), 'http://app.test/login?authError=denied');
  });

  it('reports an unauthorized token as authError=token', async () => {
    const res = await fetch(`${baseUrl}/api/auth/callback?state=s&token=bad`, { redirect: 'manual', headers: { Cookie: 'vs_oauth_state=s|/' } });
    assert.equal(res.headers.get('location'), 'http://app.test/login?authError=token');
  });

  it('requires a session for protected routes', async () => {
    const res = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(res.status, 401);
  });

  it('blocks state-changing requests without the client header (CSRF)', async () => {
    const res = await fetch(`${baseUrl}/api/scrobbles`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 403);
  });

  it('submits a signed batch and returns per-item results', async () => {
    const session = await login();
    fake.calls.splice(0);
    const now = Math.floor(Date.now() / 1000);
    const res = await fetch(`${baseUrl}/api/scrobbles`, {
      method: 'POST',
      headers: { ...headers, Cookie: session },
      body: JSON.stringify({
        scrobbles: [
          { artist: 'Metallica', track: 'Nothing Else Matters', album: 'Metallica', timestamp: now - 600, duration: 388 },
          { artist: 'Metallica', track: 'Nothing Else Matters', album: 'Metallica', timestamp: 1_050_000_000, duration: 388 },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accepted: number; ignored: number; results: { accepted: boolean; ignoredCode: number }[] };
    assert.equal(body.accepted, 1);
    assert.equal(body.results[1]!.ignoredCode, 3);
    assert.equal(fake.calls[0]!.httpMethod, 'POST');
    assert.equal(fake.calls[0]!.params['sk'], 'session-key-abc');
  });

  it('returns 400 for invalid batches', async () => {
    const session = await login();
    const res = await fetch(`${baseUrl}/api/scrobbles`, { method: 'POST', headers: { ...headers, Cookie: session }, body: JSON.stringify({ scrobbles: [] }) });
    assert.equal(res.status, 400);
    const malformed = await fetch(`${baseUrl}/api/scrobbles`, { method: 'POST', headers: { ...headers, Cookie: session }, body: '{oops' });
    assert.equal(malformed.status, 400);
  });

  it('maps a revoked session (error 9) to 401 and clears the cookie', async () => {
    const session = await login();
    fake.respondOnce('track.scrobble', () => ({ status: 403, body: { error: 9, message: 'Invalid session key' } }));
    const res = await fetch(`${baseUrl}/api/scrobbles`, {
      method: 'POST',
      headers: { ...headers, Cookie: session },
      body: JSON.stringify({ scrobbles: [{ artist: 'a', track: 't', timestamp: Math.floor(Date.now() / 1000) - 60 }] }),
    });
    assert.equal(res.status, 401);
    const body = (await res.json()) as { error: { lastfmCode: number } };
    assert.equal(body.error.lastfmCode, 9);
    assert.match(res.headers.getSetCookie().join(), /vs_session=; .*Max-Age=0/);
  });

  it('maps exhausted rate limiting to 429 with Retry-After', async () => {
    const session = await login();
    for (let i = 0; i < 3; i++) fake.respondOnce('track.search', () => ({ status: 429, body: { error: 29, message: 'Rate limit exceeded' } }));
    const res = await fetch(`${baseUrl}/api/tracks/search?q=one`, { headers: { Cookie: session } });
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '30');
    assert.equal(((await res.json()) as { error: { retryable: boolean } }).error.retryable, true);
  });

  it('looks up track info and search suggestions', async () => {
    const session = await login();
    const info = await fetch(`${baseUrl}/api/tracks/info?artist=Metallica&track=One`, { headers: { Cookie: session } });
    assert.deepEqual(await info.json(), {
      source: 'lastfm',
      artist: 'Metallica',
      track: 'One',
      album: 'Metallica',
      albumArtist: 'Metallica',
      durationSeconds: 388,
      imageUrl: 'https://img/xl.png',
    });
    const missing = await fetch(`${baseUrl}/api/tracks/info?artist=Metallica&track=Unknown`, { headers: { Cookie: session } });
    assert.equal(missing.status, 404);
    const search = await fetch(`${baseUrl}/api/tracks/search?q=nothing`, { headers: { Cookie: session } });
    assert.equal(((await search.json()) as unknown[]).length, 1);
  });

  it('logs out by expiring the cookie', async () => {
    const res = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers });
    assert.equal(res.status, 204);
    assert.match(res.headers.getSetCookie().join(), /vs_session=; .*Max-Age=0/);
  });

  it('answers unknown API routes with JSON 404', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'not_found');
  });
});
