import type { Environment } from './environment.model';

/**
 * `ng serve` settings. The dev server listens on http://127.0.0.1:4200 (Spotify rejects "localhost"
 * redirect URIs) and proxies `/api` to the BFF on :3000 (see proxy.conf.json).
 */
export const environment: Environment = {
  production: false,
  apiBaseUrl: '/api',
  logLevel: 'debug',
};
