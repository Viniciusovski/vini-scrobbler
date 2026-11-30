import type { Environment } from './environment.model';

/** `ng serve` settings. `/api` is proxied to the BFF on :3000 (see proxy.conf.json). */
export const environment: Environment = {
  production: false,
  apiBaseUrl: '/api',
  logLevel: 'debug',
};
