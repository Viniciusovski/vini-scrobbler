/**
 * In-memory stand-in for accounts.spotify.com and api.spotify.com/v1.
 * Implements the documented behaviour the BFF depends on: Basic client auth on the token
 * endpoint, `invalid_grant`, optional refresh-token rotation, bearer auth, paging, the
 * Development Mode 403 on playlists the user does not own, 404 and 429 + Retry-After.
 */
export interface FakeTrack {
  readonly name: string;
  readonly artist: string;
  readonly durationMs: number;
  readonly type?: 'track' | 'episode';
  readonly unavailable?: boolean;
  readonly local?: boolean;
}

export interface FakePlaylist {
  readonly id: string;
  readonly name: string;
  readonly ownerId: string;
  readonly tracks: readonly FakeTrack[];
}

export interface FakeSpotifyCall {
  readonly method: string;
  readonly path: string;
  readonly query: Record<string, string>;
  readonly body: Record<string, string>;
  readonly authorization: string | null;
}

type Override = () => { status: number; body: unknown; headers?: Record<string, string> };

export const PLAYLIST_IDS = { owned: '37i9dQZF1DXcBWIGoYBM5M', followed: '5ABHKGoOzxkaa28ttQV9sE', big: '1A2B3C4D5E6F7G8H9I0J1K' } as const;

export function makeTracks(count: number, prefix = 'Song'): FakeTrack[] {
  return Array.from({ length: count }, (_, i) => ({ name: `${prefix} ${i + 1}`, artist: `Artist ${(i % 3) + 1}`, durationMs: 180_000 + i * 1000 }));
}

export class FakeSpotify {
  readonly clientId = 'spotify-client-id';
  readonly clientSecret = 'spotify-client-secret';
  readonly userId = 'spotify-user';
  readonly calls: FakeSpotifyCall[] = [];
  /** Access tokens currently accepted by the Web API. */
  readonly validAccessTokens = new Set<string>();
  /** Refresh tokens currently accepted by the token endpoint. */
  readonly validRefreshTokens = new Set<string>(['refresh-1']);
  rotateRefreshTokens = false;
  /** `expires_in` returned for new access tokens (below 60 s the BFF refreshes on the next call). */
  accessTokenLifetimeSeconds = 3600;
  /** Authorization codes for which /me answers 403 (account not on the app's allowlist). */
  readonly notAllowlistedCodes = new Set<string>(['not-allowlisted-code']);
  private readonly overrides = new Map<string, Override[]>();
  private issued = 0;
  private grants = 0;

  readonly playlists: FakePlaylist[] = [
    {
      id: PLAYLIST_IDS.owned,
      name: 'Minhas favoritas',
      ownerId: 'spotify-user',
      tracks: [
        ...makeTracks(3),
        { name: 'Episode', artist: 'Podcast', durationMs: 1_800_000, type: 'episode' },
        { name: 'Gone', artist: 'Ghost', durationMs: 200_000, unavailable: true },
        { name: 'Demo', artist: 'Me', durationMs: 120_000, local: true },
      ],
    },
    { id: PLAYLIST_IDS.followed, name: 'Top Brasil', ownerId: 'spotify', tracks: makeTracks(50) },
    { id: PLAYLIST_IDS.big, name: 'Gigante', ownerId: 'spotify-user', tracks: makeTracks(130) },
  ];

  constructor(readonly redirectUri = 'http://app.test/api/spotify/callback') {}

  /** Queues a one-shot response for the next request whose path starts with `pathPrefix`. */
  respondOnce(pathPrefix: string, override: Override): this {
    const queue = this.overrides.get(pathPrefix) ?? [];
    queue.push(override);
    this.overrides.set(pathPrefix, queue);
    return this;
  }

  issueAccessToken(): string {
    const token = `access-${++this.issued}`;
    this.validAccessTokens.add(token);
    return token;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')).entries());
    const call: FakeSpotifyCall = {
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      body,
      authorization: headers.get('authorization'),
    };
    this.calls.push(call);

    const override = [...this.overrides.entries()].find(([prefix, queue]) => url.pathname.startsWith(prefix) && queue.length > 0);
    if (override) {
      const { status, body: overrideBody, headers: extra } = override[1].shift()!();
      return json(overrideBody, status, extra);
    }

    if (url.host === 'accounts.spotify.com' && url.pathname === '/api/token') return this.token(call);
    if (url.host === 'api.spotify.com') return this.api(call);
    return json({ error: { status: 404, message: 'Unknown host' } }, 404);
  };

  private token(call: FakeSpotifyCall): Response {
    const expectedAuth = `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`;
    if (call.authorization !== expectedAuth) return json({ error: 'invalid_client', error_description: 'Invalid client' }, 400);

    if (call.body['grant_type'] === 'authorization_code') {
      if (call.body['redirect_uri'] !== this.redirectUri) return json({ error: 'invalid_grant', error_description: 'Invalid redirect URI' }, 400);
      const code = call.body['code'];
      if (code !== 'good-code' && !this.notAllowlistedCodes.has(code ?? ''))
        return json({ error: 'invalid_grant', error_description: 'Invalid authorization code' }, 400);
      const accessToken = code === 'good-code' ? this.issueAccessToken() : 'blocked-token';
      // Every consent yields its own refresh token, like the real service.
      const refreshToken = `refresh-grant-${++this.grants}`;
      this.validRefreshTokens.add(refreshToken);
      return json({
        access_token: accessToken,
        token_type: 'Bearer',
        scope: 'playlist-read-private',
        expires_in: this.accessTokenLifetimeSeconds,
        refresh_token: refreshToken,
      });
    }

    if (call.body['grant_type'] === 'refresh_token') {
      const refreshToken = call.body['refresh_token'] ?? '';
      if (!this.validRefreshTokens.has(refreshToken)) return json({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, 400);
      const rotated = this.rotateRefreshTokens ? `refresh-${this.issued + 2}` : undefined;
      if (rotated) this.validRefreshTokens.add(rotated);
      return json({
        access_token: this.issueAccessToken(),
        token_type: 'Bearer',
        scope: 'playlist-read-private',
        expires_in: this.accessTokenLifetimeSeconds,
        ...(rotated ? { refresh_token: rotated } : {}),
      });
    }
    return json({ error: 'unsupported_grant_type' }, 400);
  }

  private api(call: FakeSpotifyCall): Response {
    const token = call.authorization?.replace(/^Bearer /, '') ?? '';
    if (token === 'blocked-token') return json({ error: { status: 403, message: 'User not registered in the Developer Dashboard' } }, 403);
    if (!this.validAccessTokens.has(token)) return json({ error: { status: 401, message: 'The access token expired' } }, 401);

    const path = call.path.replace(/^\/v1/, '');
    if (path === '/me') {
      return json({
        id: this.userId,
        display_name: 'Vini no Spotify',
        images: [{ url: 'https://i.scdn.co/image/avatar' }],
        external_urls: { spotify: 'https://open.spotify.com/user/spotify-user' },
      });
    }
    if (path === '/me/playlists') {
      const offset = Number(call.query['offset'] ?? 0);
      const limit = Number(call.query['limit'] ?? 20);
      const items = this.playlists.slice(offset, offset + limit).map((p) => this.summary(p));
      return json(paging(items, this.playlists.length, offset, limit, '/me/playlists'));
    }

    const match = /^\/playlists\/([^/]+)(\/items)?$/.exec(path);
    const playlist = match ? this.playlists.find((p) => p.id === match[1]) : undefined;
    if (!match || !playlist) return json({ error: { status: 404, message: 'Resource not found' } }, 404);
    if (!match[2]) return json(this.summary(playlist));
    if (playlist.ownerId !== this.userId) return json({ error: { status: 403, message: 'Forbidden' } }, 403);

    const offset = Number(call.query['offset'] ?? 0);
    const limit = Number(call.query['limit'] ?? 20);
    const entries = playlist.tracks.slice(offset, offset + limit).map((t, i) => this.entry(t, offset + i));
    return json(paging(entries, playlist.tracks.length, offset, limit, `/playlists/${playlist.id}/items`));
  }

  private summary(p: FakePlaylist): unknown {
    const owned = p.ownerId === this.userId;
    return {
      id: p.id,
      name: p.name,
      description: owned ? 'Só as <b>melhores</b> &amp; mais' : null,
      images: owned ? [{ url: `https://mosaic.scdn.co/${p.id}` }] : null,
      owner: { id: p.ownerId, display_name: p.ownerId === 'spotify' ? 'Spotify' : 'Vini no Spotify' },
      collaborative: false,
      public: true,
      snapshot_id: `snap-${p.id}`,
      external_urls: { spotify: `https://open.spotify.com/playlist/${p.id}` },
      // Development Mode: the item count is only exposed for owned/collaborative playlists.
      ...(owned ? { items: { total: p.tracks.length } } : {}),
    };
  }

  private entry(t: FakeTrack, position: number): unknown {
    if (t.unavailable) return { is_local: false, item: null };
    if (t.type === 'episode') return { is_local: false, item: { type: 'episode', id: `ep${position}`, name: t.name, duration_ms: t.durationMs } };
    return {
      is_local: t.local ?? false,
      item: {
        type: 'track',
        id: t.local ? null : `tr${position}`,
        name: t.name,
        duration_ms: t.durationMs,
        explicit: false,
        is_local: t.local ?? false,
        artists: [{ name: t.artist }, { name: 'Feat' }],
        album: { name: `${t.artist} Album`, images: [{ url: `https://i.scdn.co/image/${position}` }], artists: [{ name: t.artist }] },
      },
    };
  }
}

function paging<T>(items: readonly T[], total: number, offset: number, limit: number, path: string): unknown {
  const next = offset + limit < total ? `https://api.spotify.com/v1${path}?offset=${offset + limit}&limit=${limit}` : null;
  return { href: '', items, total, offset, limit, next, previous: null };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}
