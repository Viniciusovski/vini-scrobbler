import { HttpErrorResponse, HttpResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Logger } from '@core/logging/logger.service';
import { finalize, tap } from 'rxjs';

/** Logs method, URL (without query string, which may contain user data), status and latency. */
export const loggingInterceptor: HttpInterceptorFn = (req, next) => {
  const logger = inject(Logger);
  const startedAt = performance.now();
  const url = req.url.split('?')[0];
  let status: number | undefined;

  return next(req).pipe(
    tap({
      next: (event) => {
        if (event instanceof HttpResponse) status = event.status;
      },
      error: (error: unknown) => {
        status = error instanceof HttpErrorResponse ? error.status : undefined;
      },
    }),
    finalize(() => {
      const durationMs = Math.round(performance.now() - startedAt);
      const context = { method: req.method, url, status, durationMs };
      if (status === undefined || status >= 400 || status === 0) logger.warn('HTTP request failed', context);
      else logger.debug('HTTP request', context);
    }),
  );
};
