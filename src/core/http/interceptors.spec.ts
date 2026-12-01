import { HttpClient, HttpContext, HttpErrorResponse, HttpHeaders, HttpRequest } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SessionEvents } from '@core/auth/session-events';
import { AppError } from '@core/errors/app-error';
import { LOG_SINKS, type LogEntry } from '@core/logging/logger.service';
import { LOG_LEVEL } from '@core/logging/logger.service';
import { bffError, provideHttpTesting } from '@testing/http-testing';
import { TEST_CONFIG, provideTestDefaults, sleep } from '@testing/test-providers';
import { firstValueFrom } from 'rxjs';
import { isApiRequest } from './api.interceptor';
import { RETRY_POLICY, SKIP_SESSION_EXPIRED, withRetryPolicy } from './http-context';
import { computeDelay, shouldRetry } from './retry.interceptor';

describe('HTTP interceptors', () => {
  let client: HttpClient;
  let http: HttpTestingController;
  let expired: number;
  const logs: LogEntry[] = [];

  beforeEach(() => {
    logs.length = 0;
    TestBed.configureTestingModule({
      providers: [
        ...provideTestDefaults(),
        ...provideHttpTesting(),
        { provide: LOG_LEVEL, useValue: 'debug' },
        { provide: LOG_SINKS, useValue: [{ write: (e: LogEntry) => logs.push(e) }] },
      ],
    });
    client = TestBed.inject(HttpClient);
    http = TestBed.inject(HttpTestingController);
    expired = 0;
    TestBed.inject(SessionEvents).expired$.subscribe(() => expired++);
  });

  afterEach(() => http.verify());

  it('only decorates requests to the BFF', async () => {
    const external = firstValueFrom(client.get('https://example.com/x'));
    const req = http.expectOne('https://example.com/x');
    expect(req.request.withCredentials).toBe(false);
    expect(req.request.headers.has('X-Requested-With')).toBe(false);
    req.flush({});
    await external;
    expect(isApiRequest('/api', '/api')).toBe(true);
    expect(isApiRequest('/apix', '/api')).toBe(false);
  });

  it('retries idempotent requests on 503 and logs each attempt', async () => {
    const result = firstValueFrom(client.get<{ ok: boolean }>('/api/health'));
    http.expectOne('/api/health').flush(null, { status: 503, statusText: 'Unavailable' });
    await sleep(20);
    http.expectOne('/api/health').flush({ ok: true });
    expect((await result).ok).toBe(true);
    expect(logs.some((l) => l.message === 'Retrying HTTP request')).toBe(true);
    expect(logs.some((l) => l.message === 'HTTP request' && l.context?.['status'] === 200)).toBe(true);
  });

  it('gives up after maxRetries and converts to AppError', async () => {
    const result = firstValueFrom(client.get('/api/health')).catch((e: unknown) => e);
    for (let i = 0; i <= TEST_CONFIG.http.maxRetries; i++) {
      http.expectOne('/api/health').flush(null, { status: 0, statusText: 'Unknown Error' });
      await sleep(20);
    }
    const error = (await result.catch((e: unknown) => e)) as AppError;
    expect(error).toBeInstanceOf(AppError);
    expect(error.kind).toBe('network');
    expect(logs.some((l) => l.level === 'warn' && l.message === 'HTTP request failed')).toBe(true);
  });

  it('does not retry when the policy disables it', async () => {
    const result = firstValueFrom(client.get('/api/x', { context: withRetryPolicy({ enabled: false, allowNonIdempotent: false }) }));
    http.expectOne('/api/x').flush(null, { status: 503, statusText: 'Unavailable' });
    await expect(result).rejects.toBeDefined();
  });

  it('broadcasts session expiry on 401 from the BFF', async () => {
    const result = firstValueFrom(client.post('/api/scrobbles', {}));
    http.expectOne('/api/scrobbles').flush(bffError('unauthenticated', 'Sessão inválida'), { status: 401, statusText: 'Unauthorized' });
    const error = (await result.catch((e: unknown) => e)) as AppError;
    expect(error.message).toBe('Sessão inválida');
    expect(expired).toBe(1);
  });

  it('stays quiet on 401 when the request opts out', async () => {
    const result = firstValueFrom(client.get('/api/auth/me', { context: new HttpContext().set(SKIP_SESSION_EXPIRED, true) }));
    http.expectOne('/api/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });
    await expect(result).rejects.toBeDefined();
    expect(expired).toBe(0);
  });

  describe('retry helpers', () => {
    const rules = { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 1000 };
    const get = new HttpRequest('GET', '/api/x');
    const post = new HttpRequest('POST', '/api/x', null, { context: withRetryPolicy({ enabled: true, allowNonIdempotent: true }) });
    const err = (status: number, body: unknown = null, headers?: HttpHeaders) =>
      new HttpErrorResponse({ status, error: body, ...(headers ? { headers } : {}) });

    it('decides when to retry', () => {
      expect(shouldRetry(get, err(503))).toBe(true);
      expect(shouldRetry(get, err(400))).toBe(false);
      expect(shouldRetry(get, new Error('x'))).toBe(false);
      expect(shouldRetry(post, err(503, bffError('x', 'y', 16, true)))).toBe(true);
      expect(shouldRetry(post, err(503, bffError('x', 'y', 16, false)))).toBe(false);
      expect(shouldRetry(new HttpRequest('POST', '/api/x', null), err(429, bffError('x', 'y', 29, true)))).toBe(false);
      expect(get.context.get(RETRY_POLICY).enabled).toBe(true);
    });

    it('computes exponential backoff with jitter, capped, honouring Retry-After', () => {
      expect(computeDelay(err(503), 1, rules, () => 0)).toBe(50);
      expect(computeDelay(err(503), 3, rules, () => 1)).toBe(400);
      expect(computeDelay(err(503), 10, rules, () => 1)).toBe(1000);
      expect(computeDelay(err(429, null, new HttpHeaders({ 'Retry-After': '0.5' })), 1, rules)).toBe(500);
      expect(computeDelay(err(429, null, new HttpHeaders({ 'Retry-After': '30' })), 1, rules)).toBe(1000);
      expect(computeDelay(new Error('x'), 1, rules, () => 0)).toBe(50);
    });
  });
});
