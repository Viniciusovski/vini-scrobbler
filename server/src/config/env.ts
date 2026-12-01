/**
 * Runtime configuration read from OS environment variables.
 *
 * Third-party credentials (Last.fm, Spotify) are NEVER bundled into the Angular build:
 * the browser cannot read Windows environment variables, and anything shipped in a JS
 * bundle is public. Only this server process reads them.
 *
 * Windows (persistent, current user):
 *   setx LASTFM_API_KEY "your-api-key"
 *   setx LASTFM_SHARED_SECRET "your-shared-secret"
 *   setx SPOTIFY_CLIENT_ID "your-client-id"          (optional feature)
 *   setx SPOTIFY_CLIENT_SECRET "your-client-secret"  (optional feature)
 * (open a NEW terminal afterwards so the variables are visible)
 */
export interface SpotifyConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Must be registered verbatim in the Spotify Developer Dashboard. */
  readonly redirectUri: string;
  readonly accountsUrl: string;
  readonly apiRoot: string;
  readonly scopes: readonly string[];
  readonly requestTimeoutMs: number;
  /** Spotify refresh tokens live ~6 months; the cookie that holds them lives as long. */
  readonly sessionMaxAgeSeconds: number;
}

/**
 * Read-only access to the user's playlists (including private and collaborative ones).
 * `user-read-private` gives the profile basics used to link the account.
 */
export const SPOTIFY_SCOPES: readonly string[] = ['playlist-read-private', 'playlist-read-collaborative', 'user-read-private'];

export interface ServerConfig {
  readonly lastfm: {
    readonly apiKey: string;
    readonly sharedSecret: string;
    readonly apiRoot: string;
    readonly authUrl: string;
    /** Upper bound for outbound calls per second (Last.fm asks clients to stay ~5 req/s). */
    readonly maxRequestsPerSecond: number;
    readonly requestTimeoutMs: number;
  };
  /** `null` when SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are not set (feature disabled). */
  readonly spotify: SpotifyConfig | null;
  readonly port: number;
  /** Public origin the browser uses to reach the app (used to build the OAuth callback). */
  readonly appBaseUrl: string;
  /** Secret used to derive the session-cookie encryption key. Falls back to the shared secret. */
  readonly sessionSecret: string;
  readonly sessionMaxAgeSeconds: number;
  readonly isProduction: boolean;
  /** Directory with the compiled Angular app, served in production. */
  readonly staticDir: string | null;
  readonly logLevel: 'debug' | 'info' | 'warn' | 'error';
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new ConfigError(
      `Missing environment variable ${name}.\n` +
        `  Windows (PowerShell/CMD): setx ${name} "<value>"  — then open a new terminal.\n` +
        `  Linux/macOS: export ${name}="<value>"`,
    );
  }
  return value;
}

function intOr(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ConfigError(`Environment variable ${name} must be a positive integer, got "${raw}".`);
  }
  return parsed;
}

function parseLogLevel(raw: string | undefined): ServerConfig['logLevel'] {
  const value = (raw ?? '').trim().toLowerCase();
  return value === 'debug' || value === 'warn' || value === 'error' ? value : 'info';
}

function parseAbsoluteUrl(value: string, name: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new ConfigError(`${name} must be an absolute URL, got "${value}".`);
  }
}

/**
 * The Spotify integration is optional: without credentials the rest of the app keeps working
 * and the UI explains how to enable it. Half-configured credentials are a startup error.
 */
export function loadSpotifyConfig(env: Env, appBaseUrl: string): SpotifyConfig | null {
  const clientId = env['SPOTIFY_CLIENT_ID']?.trim();
  const clientSecret = env['SPOTIFY_CLIENT_SECRET']?.trim();
  if (!clientId && !clientSecret) return null;
  if (!clientId || !clientSecret) {
    throw new ConfigError(
      `Spotify is half-configured: set both SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET (or neither to disable the feature).\n` +
        `  Windows (PowerShell/CMD): setx ${clientId ? 'SPOTIFY_CLIENT_SECRET' : 'SPOTIFY_CLIENT_ID'} "<value>"  — then open a new terminal.`,
    );
  }

  const redirectUri = env['SPOTIFY_REDIRECT_URI']?.trim() || `${appBaseUrl}/api/spotify/callback`;
  const redirect = parseAbsoluteUrl(redirectUri, 'SPOTIFY_REDIRECT_URI');
  // Spotify rule (enforced since April 2025): "localhost is not allowed as redirect URI".
  if (redirect.hostname === 'localhost') {
    throw new ConfigError(
      `Spotify does not accept "localhost" in redirect URIs (got "${redirectUri}").\n` +
        `  Use the loopback IP instead: setx APP_BASE_URL "http://127.0.0.1:4200" and open the app at that address.`,
    );
  }
  const isLoopback = redirect.hostname === '127.0.0.1' || redirect.hostname === '[::1]';
  if (redirect.protocol !== 'https:' && !isLoopback) {
    throw new ConfigError(`SPOTIFY_REDIRECT_URI must use HTTPS unless it points to a loopback address (got "${redirectUri}").`);
  }
  // The callback sets the Spotify session cookie, so it must live on the same origin as the app.
  if (redirect.origin !== new URL(appBaseUrl).origin) {
    throw new ConfigError(`SPOTIFY_REDIRECT_URI (${redirect.origin}) must be on the same origin as APP_BASE_URL (${appBaseUrl}).`);
  }

  return {
    clientId,
    clientSecret,
    redirectUri,
    accountsUrl: 'https://accounts.spotify.com',
    apiRoot: 'https://api.spotify.com/v1',
    scopes: SPOTIFY_SCOPES,
    requestTimeoutMs: intOr(env, 'SPOTIFY_TIMEOUT_MS', 15_000),
    sessionMaxAgeSeconds: 60 * 60 * 24 * 180,
  };
}

export function loadConfig(env: Env = process.env): ServerConfig {
  const isProduction = env['NODE_ENV'] === 'production';
  const port = intOr(env, 'PORT', 3000);
  // 127.0.0.1 (not "localhost"): Spotify only accepts loopback IP literals in redirect URIs.
  const appBaseUrl = (env['APP_BASE_URL']?.trim() || (isProduction ? `http://127.0.0.1:${port}` : 'http://127.0.0.1:4200')).replace(/\/+$/, '');
  parseAbsoluteUrl(appBaseUrl, 'APP_BASE_URL');

  const sharedSecret = required(env, 'LASTFM_SHARED_SECRET');

  return {
    lastfm: {
      apiKey: required(env, 'LASTFM_API_KEY'),
      sharedSecret,
      apiRoot: 'https://ws.audioscrobbler.com/2.0/',
      authUrl: 'https://www.last.fm/api/auth/',
      maxRequestsPerSecond: intOr(env, 'LASTFM_MAX_RPS', 4),
      requestTimeoutMs: intOr(env, 'LASTFM_TIMEOUT_MS', 15_000),
    },
    spotify: loadSpotifyConfig(env, appBaseUrl),
    port,
    appBaseUrl,
    sessionSecret: env['SESSION_SECRET']?.trim() || sharedSecret,
    sessionMaxAgeSeconds: intOr(env, 'SESSION_MAX_AGE_SECONDS', 60 * 60 * 24 * 30),
    isProduction,
    staticDir: env['STATIC_DIR']?.trim() || (isProduction ? 'dist/vini-scrobbler/browser' : null),
    logLevel: parseLogLevel(env['LOG_LEVEL']),
  };
}
