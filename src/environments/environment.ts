import type { Environment } from './environment.model';

/**
 * Production build settings.
 * No Last.fm or Spotify credentials live here on purpose: the browser bundle is public.
 * They are read from OS environment variables by the BFF (server/).
 */
export const environment: Environment = {
  production: true,
  apiBaseUrl: '/api',
  logLevel: 'warn',
};
