import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { SessionEvents } from '@core/auth/session-events';
import { APP_CONFIG } from '@core/config/app-config';
import { toAppError } from '@core/errors/app-error';
import { catchError, throwError } from 'rxjs';
import { isApiRequest } from './api.interceptor';
import { SKIP_SESSION_EXPIRED } from './http-context';

/**
 * Normalises every HTTP failure into an `AppError` and broadcasts session expiry
 * (401 from the BFF, e.g. the user revoked the app on last.fm → Last.fm error 9).
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const { apiBaseUrl } = inject(APP_CONFIG);
  const sessionEvents = inject(SessionEvents);

  return next(req).pipe(
    catchError((error: unknown) => {
      const appError = toAppError(error);
      if (appError.kind === 'unauthorized' && isApiRequest(req.url, apiBaseUrl) && !req.context.get(SKIP_SESSION_EXPIRED)) {
        sessionEvents.notifyExpired();
      }
      return throwError(() => appError);
    }),
  );
};
