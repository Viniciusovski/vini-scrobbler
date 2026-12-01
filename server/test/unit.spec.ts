import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { ConfigError, loadConfig } from '../src/config/env.js';
import { parseCookies, serializeCookie } from '../src/http/cookies.js';
import { ValidationError, parseScrobbleBatch } from '../src/http/validation.js';
import { LastFmClient } from '../src/lastfm/lastfm-client.js';
import { LastFmApiError } from '../src/lastfm/lastfm-error.js';
import { mapScrobbleResponse, mapTrackInfo, toScrobbleParams } from '../src/lastfm/lastfm.mapper.js';
import { RateLimiter } from '../src/lastfm/rate-limiter.js';
import { buildApiSignature } from '../src/lastfm/signature.js';
import { createLogger, redact } from '../src/logging/logger.js';
import { extractCallbackParams, sanitizeReturnUrl } from '../src/routes/auth.routes.js';
import { SessionCipher } from '../src/session/session-cipher.js';
import { FakeLastFm } from './fakes/fake-lastfm.js';

const silentLogger = createLogger('error', () => undefined);
const md5 = (s: string): string => createHash('md5').update(s, 'utf8').digest('hex');

describe('buildApiSignature', () => {
  it('sorts params, concatenates name+value, appends the secret and md5-hashes it', () => {
    const sig = buildApiSignature({ token: 'yyy', method: 'auth.getSession', api_key: 'xxx' }, 'zzz');
    assert.equal(sig, md5('api_keyxxxmethodauth.getSessiontokenyyyzzz'));
  });

  it('excludes format and callback', () => {
    const withExtras = buildApiSignature({ method: 'm', api_key: 'k', format: 'json', callback: 'cb' }, 's');
    assert.equal(withExtras, buildApiSignature({ method: 'm', api_key: 'k' }, 's'));
  });

  it('hashes UTF-8 values (accents, CJK)', () => {
    assert.equal(buildApiSignature({ 'artist[0]': 'Sigur Rós', 'track[0]': '東京' }, 's'), md5('artist[0]Sigur Róstrack[0]東京s'));
  });
});

describe('SessionCipher', () => {
  const secret = 'a-very-long-session-secret';

  it('round-trips a session', () => {
    const cipher = new SessionCipher(secret, 3600, () => 1000);
    assert.deepEqual(cipher.open(cipher.seal({ name: 'vini', sk: 'abc' })), { name: 'vini', sk: 'abc', iat: 1000 });
  });

  it('rejects tampered, foreign, malformed and expired values', () => {
    let now = 1000;
    const cipher = new SessionCipher(secret, 60, () => now);
    const sealed = cipher.seal({ name: 'vini', sk: 'abc' });
    const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
    assert.equal(cipher.open(tampered), null);
    assert.equal(new SessionCipher('another-secret-value!!', 60, () => now).open(sealed), null);
    assert.equal(cipher.open('garbage'), null);
    assert.equal(cipher.open('v1.AAAA'), null);
    assert.equal(cipher.open(undefined), null);
    now += 61;
    assert.equal(cipher.open(sealed), null);
  });

  it('refuses short secrets', () => {
    assert.throws(() => new SessionCipher('short', 60));
  });
});

describe('lastfm mapper', () => {
  const sent = [
    { artist: 'Metallica', track: 'One', timestamp: 1_700_000_000 },
    { artist: 'Metallica', track: 'One', timestamp: 1_000 },
  ];

  it('normalises a single-object response', () => {
    const result = mapScrobbleResponse(
      {
        scrobbles: {
          scrobble: { artist: { '#text': 'Metallica', corrected: '1' }, track: { '#text': 'One' }, timestamp: '1700000000', ignoredMessage: { code: '0' } },
          '@attr': { accepted: 1, ignored: 0 },
        },
      },
      [sent[0]!],
    );
    assert.equal(result.accepted, 1);
    assert.equal(result.results[0]!.corrected, true);
  });

  it('maps ignored codes to friendly messages and flags missing entries', () => {
    const result = mapScrobbleResponse(
      {
        scrobbles: {
          scrobble: [{ artist: { '#text': 'Metallica' }, track: { '#text': 'One' }, timestamp: 1, ignoredMessage: { code: 3 } }],
          '@attr': { accepted: 0, ignored: 1 },
        },
      },
      sent,
    );
    assert.equal(result.results[0]!.ignoredCode, 3);
    assert.equal(result.results[0]!.ignoredMessage, 'Data muito antiga para o Last.fm');
    assert.equal(result.results[1]!.accepted, false);
    assert.equal(result.ignored, 2);
  });

  it('expands batches into array notation', () => {
    const params = toScrobbleParams([{ artist: 'A', track: 'T', album: 'Al', duration: 200, timestamp: 5 }]);
    assert.deepEqual(params, { 'artist[0]': 'A', 'track[0]': 'T', 'timestamp[0]': '5', 'chosenByUser[0]': '1', 'album[0]': 'Al', 'duration[0]': '200' });
  });

  it('converts track duration from ms to seconds', () => {
    const info = mapTrackInfo({ track: { name: 'One', duration: '446000', artist: { name: 'Metallica' } } });
    assert.equal(info.durationSeconds, 446);
    assert.equal(info.album, null);
  });
});

describe('parseScrobbleBatch', () => {
  const now = 1_700_000_000;

  it('accepts and trims a valid batch', () => {
    const [item] = parseScrobbleBatch({ scrobbles: [{ artist: ' Metallica ', track: 'One', album: '', timestamp: now - 60, duration: 446 }] }, now);
    assert.deepEqual(item, { artist: 'Metallica', track: 'One', timestamp: now - 60, duration: 446 });
  });

  for (const [label, body] of [
    ['non-array', { scrobbles: 'x' }],
    ['empty', { scrobbles: [] }],
    ['too many', { scrobbles: Array.from({ length: 51 }, () => ({ artist: 'a', track: 't', timestamp: now })) }],
    ['missing artist', { scrobbles: [{ track: 't', timestamp: now }] }],
    ['float timestamp', { scrobbles: [{ artist: 'a', track: 't', timestamp: 1.5 }] }],
    ['future', { scrobbles: [{ artist: 'a', track: 't', timestamp: now + 3600 }] }],
    ['ancient', { scrobbles: [{ artist: 'a', track: 't', timestamp: 100 }] }],
    ['bad duration', { scrobbles: [{ artist: 'a', track: 't', timestamp: now, duration: -1 }] }],
  ] as const) {
    it(`rejects ${label}`, () => assert.throws(() => parseScrobbleBatch(body, now), ValidationError));
  }
});

describe('RateLimiter', () => {
  it('spaces calls according to the configured rate', async () => {
    const clock = 0;
    const waits: number[] = [];
    const limiter = new RateLimiter(
      4,
      () => clock,
      async (ms) => {
        waits.push(ms);
      },
    );
    await Promise.all([1, 2, 3].map(() => limiter.schedule(async () => clock)));
    assert.deepEqual(waits, [250, 500]);
    limiter.penalize(5000);
    await limiter.schedule(async () => undefined);
    assert.equal(waits.at(-1), 5000);
    assert.throws(() => new RateLimiter(0));
  });
});

describe('LastFmClient', () => {
  const build = (fake: FakeLastFm) =>
    new LastFmClient({
      apiKey: fake.apiKey,
      sharedSecret: fake.sharedSecret,
      apiRoot: 'https://ws.audioscrobbler.com/2.0/',
      requestTimeoutMs: 1000,
      rateLimiter: new RateLimiter(1000),
      logger: silentLogger,
      fetchFn: fake.fetch,
      sleep: async () => undefined,
    });

  it('produces signatures the API accepts', async () => {
    const fake = new FakeLastFm();
    const session = await build(fake).call<{ session: { key: string } }>('auth.getSession', { token: 'good-token' }, { signed: true });
    assert.equal(session.session.key, 'session-key-abc');
    assert.equal(fake.calls[0]!.params['format'], 'json');
  });

  it('retries transient errors (29, 16) and then succeeds', async () => {
    const fake = new FakeLastFm()
      .respondOnce('track.search', () => ({ status: 429, body: { error: 29, message: 'Rate limit exceeded' } }))
      .respondOnce('track.search', () => ({ status: 503, body: { error: 16, message: 'Temporary error' } }));
    await build(fake).call('track.search', { track: 'one' });
    assert.equal(fake.calls.length, 3);
  });

  it('does not retry permanent errors', async () => {
    const fake = new FakeLastFm();
    await assert.rejects(
      build(fake).call('track.scrobble', { sk: 'bad' }, { signed: true, httpMethod: 'POST' }),
      (e: LastFmApiError) => e.code === 9 && e.httpStatus === 401,
    );
    assert.equal(fake.calls.length, 1);
  });

  it('wraps network failures and invalid JSON', async () => {
    const base = new FakeLastFm();
    const failing = new LastFmClient({
      ...{
        apiKey: 'k',
        sharedSecret: 's',
        apiRoot: 'https://x/',
        requestTimeoutMs: 10,
        rateLimiter: new RateLimiter(1000),
        logger: silentLogger,
        sleep: async () => undefined,
        maxRetries: 0,
      },
      fetchFn: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await assert.rejects(failing.call('track.search', {}), (e: LastFmApiError) => e.code === null && e.httpStatus === 503);
    const html = new LastFmClient({
      apiKey: base.apiKey,
      sharedSecret: 's',
      apiRoot: 'https://x/',
      requestTimeoutMs: 10,
      rateLimiter: new RateLimiter(1000),
      logger: silentLogger,
      maxRetries: 0,
      fetchFn: async () => new Response('<html>', { status: 502 }),
    });
    await assert.rejects(html.call('track.search', {}), LastFmApiError);
  });
});

describe('config', () => {
  it('requires both credentials', () => {
    assert.throws(() => loadConfig({}), ConfigError);
    assert.throws(() => loadConfig({ LASTFM_API_KEY: 'k' }), /LASTFM_SHARED_SECRET/);
  });

  it('applies defaults and validates numbers', () => {
    const config = loadConfig({ LASTFM_API_KEY: 'k', LASTFM_SHARED_SECRET: 'secret-value-1234' });
    assert.equal(config.port, 3000);
    assert.equal(config.appBaseUrl, 'http://127.0.0.1:4200');
    assert.equal(config.sessionSecret, 'secret-value-1234');
    assert.throws(() => loadConfig({ LASTFM_API_KEY: 'k', LASTFM_SHARED_SECRET: 's', PORT: 'abc' }), ConfigError);
    assert.throws(() => loadConfig({ LASTFM_API_KEY: 'k', LASTFM_SHARED_SECRET: 's', APP_BASE_URL: 'nope' }), ConfigError);
  });
});

describe('http helpers', () => {
  it('parses and serialises cookies', () => {
    assert.deepEqual(parseCookies('a=1; b=hello%20world; broken'), { a: '1', b: 'hello world' });
    assert.equal(serializeCookie('x', 'y', { maxAgeSeconds: 10, secure: true }), 'x=y; Path=/; Max-Age=10; HttpOnly; Secure; SameSite=Lax');
  });

  it('only allows relative return URLs', () => {
    assert.equal(sanitizeReturnUrl('/history'), '/history');
    assert.equal(sanitizeReturnUrl('//evil.com'), '/scrobble');
    assert.equal(sanitizeReturnUrl('https://evil.com'), '/scrobble');
    assert.equal(sanitizeReturnUrl(undefined), '/scrobble');
  });

  it('recovers a token appended with a second "?"', () => {
    assert.deepEqual(extractCallbackParams({ state: 'abc?token=t1' }), { token: 't1', state: 'abc' });
    assert.deepEqual(extractCallbackParams({ state: 'abc', token: 't2' }), { token: 't2', state: 'abc' });
  });

  it('redacts secrets from log payloads', () => {
    assert.deepEqual(redact({ sk: 'x', token: 'y', user: 'vini' }), { sk: '[redacted]', token: '[redacted]', user: 'vini' });
    const lines: string[] = [];
    createLogger('info', (l) => lines.push(l)).debug('ignored');
    assert.equal(lines.length, 0);
  });
});
