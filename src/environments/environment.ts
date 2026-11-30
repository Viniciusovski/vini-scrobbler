import type { Environment } from './environment.model';

/**
 * Production build settings.
 * No Last.fm credentials live here on purpose: the browser bundle is public.
 * The API key and shared secret are read from OS environment variables by the BFF (server/).
 */
export const environment: Environment = {
  production: true,
  apiBaseUrl: '/api',
  logLevel: 'warn',
};
