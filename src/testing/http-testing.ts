import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { apiInterceptor } from '@core/http/api.interceptor';
import { errorInterceptor } from '@core/http/error.interceptor';
import { loggingInterceptor } from '@core/http/logging.interceptor';
import { retryInterceptor } from '@core/http/retry.interceptor';

/** Real interceptor chain (same order as app.config.ts) on top of HttpTestingController. */
export function provideHttpTesting() {
  return [provideHttpClient(withXhr(), withInterceptors([apiInterceptor, loggingInterceptor, errorInterceptor, retryInterceptor])), provideHttpClientTesting()];
}

/** Body the BFF sends for errors (server/src/contracts/api.contracts.ts). */
export function bffError(code: string, message: string, lastfmCode: number | null = null, retryable = false) {
  return { error: { code, message, lastfmCode, retryable } };
}
