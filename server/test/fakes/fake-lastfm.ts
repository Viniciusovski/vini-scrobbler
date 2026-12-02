import { createHash } from 'node:crypto';

export interface RecordedCall {
  readonly httpMethod: string;
  readonly params: Record<string, string>;
}

type Handler = (params: Record<string, string>) => { status?: number; body: unknown };

/**
 * In-memory stand-in for https://ws.audioscrobbler.com/2.0/.
 * It re-validates `api_sig` with its own implementation of the spec, so a signing bug
 * in production code makes the tests fail exactly like the real API would (error 13).
 */
export class FakeLastFm {
  readonly calls: RecordedCall[] = [];
  private readonly overrides = new Map<string, Handler[]>();

  constructor(
    readonly apiKey = 'test-api-key',
    readonly sharedSecret = 'test-shared-secret-123',
  ) {}

  /** Queues a one-shot response for the next call to `method`. */
  respondOnce(method: string, handler: Handler): this {
    const queue = this.overrides.get(method) ?? [];
    queue.push(handler);
    this.overrides.set(method, queue);
    return this;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const httpMethod = init?.method ?? 'GET';
    const params = Object.fromEntries((httpMethod === 'POST' ? new URLSearchParams(String(init?.body ?? '')) : url.searchParams).entries());
    this.calls.push({ httpMethod, params });

    const method = params['method'] ?? '';
    const reply = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (params['api_key'] !== this.apiKey) return reply({ error: 10, message: 'Invalid API key' }, 403);
    if (params['api_sig'] !== undefined && params['api_sig'] !== this.expectedSignature(params)) {
      return reply({ error: 13, message: 'Invalid method signature supplied' }, 403);
    }

    const override = this.overrides.get(method)?.shift();
    if (override) {
      const { status, body } = override(params);
      return reply(body, status);
    }

    switch (method) {
      case 'auth.getSession':
        if (!params['api_sig']) return reply({ error: 13, message: 'Signature required' }, 403);
        return params['token'] === 'good-token'
          ? reply({ session: { name: 'vini', key: 'session-key-abc', subscriber: 0 } })
          : reply({ error: 14, message: 'Unauthorized Token - This token has not been authorized' }, 403);
      case 'user.getInfo':
        return reply({
          user: {
            name: params['user'],
            realname: 'Vini',
            url: `https://www.last.fm/user/${params['user']}`,
            playcount: '1234',
            image: [
              { '#text': '', size: 'small' },
              { '#text': 'https://img/large.png', size: 'large' },
            ],
          },
        });
      case 'track.scrobble':
        return this.scrobble(params, reply);
      case 'track.getInfo':
        return params['track'] === 'Unknown'
          ? reply({ error: 6, message: 'Track not found' }, 400)
          : reply({
              track: {
                name: params['track'],
                duration: '388000',
                artist: { name: params['artist'] },
                album: { title: 'Metallica', artist: params['artist'], image: [{ '#text': 'https://img/xl.png', size: 'extralarge' }] },
              },
            });
      case 'user.getRecentTracks':
        return reply({
          recenttracks: {
            track: [
              {
                name: 'Fade to Black',
                url: 'https://www.last.fm/music/Metallica/_/Fade+to+Black',
                artist: { '#text': 'Metallica' },
                album: { '#text': 'Ride the Lightning' },
                image: [{ '#text': 'https://img/s.png', size: 'small' }],
                '@attr': { nowplaying: 'true' },
              },
              { name: 'One', artist: { '#text': 'Metallica' }, album: { '#text': '' }, image: [], date: { uts: '1736000000', '#text': '04 Jan 2025' } },
            ],
            '@attr': { page: params['page'] ?? '1', totalPages: '7', total: '340', perPage: params['limit'] ?? '50', user: params['user'] ?? '' },
          },
        });
      case 'track.search':
        return reply({ results: { trackmatches: { track: [{ name: 'Nothing Else Matters', artist: 'Metallica', listeners: '2000000', image: [] }] } } });
      default:
        return reply({ error: 3, message: 'Invalid Method' }, 400);
    }
  };

  expectedSignature(params: Record<string, string>): string {
    const base = Object.keys(params)
      .filter((k) => k !== 'format' && k !== 'callback' && k !== 'api_sig')
      .sort()
      .map((k) => k + params[k])
      .join('');
    return createHash('md5')
      .update(base + this.sharedSecret, 'utf8')
      .digest('hex');
  }

  private scrobble(params: Record<string, string>, reply: (body: unknown, status?: number) => Response): Response {
    if (params['sk'] !== 'session-key-abc') return reply({ error: 9, message: 'Invalid session key - Please re-authenticate' }, 403);
    const entries: unknown[] = [];
    for (let i = 0; params[`artist[${i}]`] !== undefined; i++) {
      const tooOld = Number(params[`timestamp[${i}]`]) < 1_100_000_000;
      entries.push({
        artist: { corrected: '0', '#text': params[`artist[${i}]`] },
        track: { corrected: '0', '#text': params[`track[${i}]`] },
        album: { corrected: '0', '#text': params[`album[${i}]`] ?? '' },
        albumArtist: { corrected: '0', '#text': '' },
        timestamp: params[`timestamp[${i}]`],
        ignoredMessage: { code: tooOld ? '3' : '0', '#text': tooOld ? 'Timestamp too old' : '' },
      });
    }
    const ignored = entries.filter((e) => (e as { ignoredMessage: { code: string } }).ignoredMessage.code !== '0').length;
    return reply({ scrobbles: { scrobble: entries.length === 1 ? entries[0] : entries, '@attr': { accepted: entries.length - ignored, ignored } } });
  }
}
