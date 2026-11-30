import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { APP_CONFIG } from '@core/config/app-config';

/** Header the BFF requires on state-changing calls (CSRF defence, see server/src/http/middleware.ts). */
export const CLIENT_HEADER = 'X-Requested-With';
export const CLIENT_HEADER_VALUE = 'vini-scrobbler';

export function isApiRequest(url: string, apiBaseUrl: string): boolean {
  return url === apiBaseUrl || url.startsWith(`${apiBaseUrl}/`);
}

/**
 * Applies to BFF calls only: sends the httpOnly session cookie and the anti-CSRF header.
 * There is no bearer token to attach — the browser never sees the Last.fm session key.
 */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  const { apiBaseUrl } = inject(APP_CONFIG);
  if (!isApiRequest(req.url, apiBaseUrl)) return next(req);
  return next(req.clone({ withCredentials: true, setHeaders: { [CLIENT_HEADER]: CLIENT_HEADER_VALUE, Accept: 'application/json' } }));
};
