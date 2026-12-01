import { type ErrorHandler, Injectable, inject } from '@angular/core';
import { Logger } from '@core/logging/logger.service';
import { NotificationService } from '@core/notifications/notification.service';
import { toAppError } from './app-error';

/**
 * Last line of defence for errors nobody handled (template errors, unhandled promise
 * rejections, unsubscribed observable errors). Logs with context and shows a generic toast.
 */
@Injectable()
export class GlobalErrorHandler implements ErrorHandler {
  private readonly logger = inject(Logger);
  private readonly notifications = inject(NotificationService);

  handleError(error: unknown): void {
    const appError = toAppError(unwrap(error));
    this.logger.error('Unhandled error', { kind: appError.kind, message: appError.message, stack: appError.stack });
    // Session expiry is handled by the auth flow (redirect), no extra toast needed.
    if (appError.kind !== 'unauthorized') this.notifications.error(appError.message);
  }
}

/** Zone-less Angular may wrap rejections; reach the original error. */
function unwrap(error: unknown): unknown {
  const candidate = error as { rejection?: unknown; ngOriginalError?: unknown } | null;
  return candidate?.rejection ?? candidate?.ngOriginalError ?? error;
}
