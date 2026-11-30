/**
 * Runtime configuration read from OS environment variables.
 *
 * The Last.fm credentials are NEVER bundled into the Angular build: the browser
 * cannot read Windows environment variables, and anything shipped in a JS bundle
 * is public. Only this server process reads them.
 *
 * Windows (persistent, current user):
 *   setx LASTFM_API_KEY "your-api-key"
 *   setx LASTFM_SHARED_SECRET "your-shared-secret"
 * (open a NEW terminal afterwards so the variables are visible)
 */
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

export function loadConfig(env: Env = process.env): ServerConfig {
  const isProduction = env['NODE_ENV'] === 'production';
  const port = intOr(env, 'PORT', 3000);
  const appBaseUrl = (env['APP_BASE_URL']?.trim() || (isProduction ? `http://localhost:${port}` : 'http://localhost:4200')).replace(/\/+$/, '');

  try {
    new URL(appBaseUrl);
  } catch {
    throw new ConfigError(`APP_BASE_URL must be an absolute URL, got "${appBaseUrl}".`);
  }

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
    port,
    appBaseUrl,
    sessionSecret: env['SESSION_SECRET']?.trim() || sharedSecret,
    sessionMaxAgeSeconds: intOr(env, 'SESSION_MAX_AGE_SECONDS', 60 * 60 * 24 * 30),
    isProduction,
    staticDir: env['STATIC_DIR']?.trim() || (isProduction ? 'dist/vini-scrobbler/browser' : null),
    logLevel: parseLogLevel(env['LOG_LEVEL']),
  };
}
