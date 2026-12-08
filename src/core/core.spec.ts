import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { CLOCK, ID_GENERATOR, PAGE_NAVIGATOR } from '@core/browser/browser.tokens';
import { AppError, toAppError } from '@core/errors/app-error';
import { GlobalErrorHandler } from '@core/errors/global-error-handler';
import { PtBrDateAdapter } from '@core/i18n/pt-br-date-adapter';
import { ConsoleLogSink, LOG_LEVEL, LOG_SINKS, Logger, type LogEntry } from '@core/logging/logger.service';
import { NotificationService } from '@core/notifications/notification.service';
import { BROWSER_STORAGE, MemoryStore, StorageService } from '@core/storage/storage.service';
import { ThemeService } from '@core/theme/theme.service';
import { provideNativeDateAdapter } from '@angular/material/core';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideTestDefaults } from '@testing/test-providers';

describe('core', () => {
  describe('toAppError', () => {
    const http = (status: number, error: unknown = null, headers?: HttpHeaders) => new HttpErrorResponse({ status, error, ...(headers ? { headers } : {}) });

    it('maps HTTP statuses to kinds', () => {
      const cases: [number, string][] = [
        [0, 'network'],
        [400, 'validation'],
        [401, 'unauthorized'],
        [403, 'forbidden'],
        [404, 'not-found'],
        [422, 'validation'],
        [429, 'rate-limited'],
        [502, 'unavailable'],
        [503, 'unavailable'],
        [500, 'server'],
        [418, 'unknown'],
      ];
      for (const [status, kind] of cases) expect([status, toAppError(http(status)).kind]).toEqual([status, kind]);
    });

    it('uses the BFF error body when present', () => {
      const error = toAppError(
        http(429, { error: { code: 'x', message: 'Calma!', lastfmCode: 29, retryable: true } }, new HttpHeaders({ 'Retry-After': '30' })),
      );
      expect(error.message).toBe('Calma!');
      expect(error.lastfmCode).toBe(29);
      expect(error.retryable).toBe(true);
      expect(error.status).toBe(429);
      expect(error.options.retryAfterSeconds).toBe(30);
    });

    it('parses HTTP-date Retry-After and ignores garbage', () => {
      const future = new Date(Date.now() + 10_000).toUTCString();
      expect(toAppError(http(503, null, new HttpHeaders({ 'Retry-After': future }))).options.retryAfterSeconds).toBeGreaterThan(0);
      expect(toAppError(http(503, null, new HttpHeaders({ 'Retry-After': 'soon' }))).options.retryAfterSeconds).toBeNull();
    });

    it('wraps plain errors and unknown values, and passes AppErrors through', () => {
      const appError = new AppError('validation', 'x');
      expect(toAppError(appError)).toBe(appError);
      expect(toAppError(new Error('boom')).message).toBe('boom');
      expect(toAppError('weird').kind).toBe('unknown');
      expect(new AppError('unknown', 'x').lastfmCode).toBeNull();
      expect(new AppError('unknown', 'x').retryable).toBe(false);
    });
  });

  describe('Logger', () => {
    it('filters by level and redacts sensitive keys', () => {
      const entries: LogEntry[] = [];
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          { provide: LOG_LEVEL, useValue: 'info' },
          { provide: LOG_SINKS, useValue: [{ write: (e: LogEntry) => entries.push(e) }] },
        ],
      });
      const logger = TestBed.inject(Logger);
      logger.debug('hidden');
      logger.info('shown', { token: 'abc', user: 'vini' });
      logger.warn('w');
      logger.error('e');
      expect(entries.map((e) => e.message)).toEqual(['shown', 'w', 'e']);
      expect(entries[0]!.context).toEqual({ token: '[redacted]', user: 'vini' });
    });

    it('writes to the console', () => {
      const spy = jest.spyOn(console, 'warn');
      new ConsoleLogSink().write({ level: 'warn', message: 'm', timestamp: '' });
      new ConsoleLogSink().write({ level: 'warn', message: 'm', context: { a: 1 }, timestamp: '' });
      expect(spy).toHaveBeenCalledWith('[vini_scrobbler] m');
      expect(spy).toHaveBeenCalledWith('[vini_scrobbler] m', { a: 1 });
    });
  });

  describe('StorageService', () => {
    let storage: StorageService;
    let store: MemoryStore;
    const isNumberArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === 'number');

    beforeEach(() => {
      store = new MemoryStore();
      TestBed.configureTestingModule({ providers: provideTestDefaults({ storage: store }) });
      storage = TestBed.inject(StorageService);
    });

    it('round-trips versioned, namespaced data', () => {
      expect(storage.write('k', 1, [1, 2])).toBe(true);
      expect(store.getItem('vini_scrobbler:k')).toBe('{"v":1,"data":[1,2]}');
      expect(storage.read('k', 1, isNumberArray)).toEqual([1, 2]);
      storage.remove('k');
      expect(storage.read('k', 1, isNumberArray)).toBeNull();
    });

    it('discards data with another version, wrong shape or corrupted JSON', () => {
      storage.write('k', 1, [1]);
      expect(storage.read('k', 2, isNumberArray)).toBeNull();
      store.setItem('vini_scrobbler:k', '{"v":1,"data":["x"]}');
      expect(storage.read('k', 1, isNumberArray)).toBeNull();
      store.setItem('vini_scrobbler:k', '{oops');
      expect(storage.read('k', 1, isNumberArray)).toBeNull();
      expect(store.getItem('vini_scrobbler:k')).toBeNull();
    });

    it('reports write failures (quota exceeded)', () => {
      jest.spyOn(store, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      expect(storage.write('k', 1, [1])).toBe(false);
    });
  });

  describe('default browser tokens', () => {
    beforeEach(() => TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] }));

    it('provide real implementations', () => {
      expect(TestBed.inject(CLOCK)()).toBeInstanceOf(Date);
      const id = TestBed.inject(ID_GENERATOR);
      expect(id()).not.toBe(id());
      expect(typeof TestBed.inject(PAGE_NAVIGATOR).assign).toBe('function');
      expect(TestBed.inject(BROWSER_STORAGE)).toBeTruthy();
    });
  });

  describe('GlobalErrorHandler', () => {
    let notifications: jest.Mocked<NotificationService>;

    beforeEach(() => {
      notifications = { success: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as jest.Mocked<NotificationService>;
      TestBed.configureTestingModule({
        providers: [
          ...provideTestDefaults(),
          { provide: ErrorHandler, useClass: GlobalErrorHandler },
          { provide: NotificationService, useValue: notifications },
        ],
      });
    });

    it('logs and notifies unexpected errors, unwrapping promise rejections', () => {
      const handler = TestBed.inject(ErrorHandler);
      handler.handleError({ rejection: new Error('async boom') });
      expect(notifications.error).toHaveBeenCalledWith('async boom');
    });

    it('stays silent for session expiry', () => {
      TestBed.inject(ErrorHandler).handleError(new AppError('unauthorized', 'x'));
      expect(notifications.error).not.toHaveBeenCalled();
    });
  });

  describe('NotificationService', () => {
    it('opens tone-specific snackbars', () => {
      TestBed.configureTestingModule({ providers: provideTestDefaults() });
      const snack = TestBed.inject(MatSnackBar);
      const open = jest.spyOn(snack, 'open');
      const service = TestBed.inject(NotificationService);
      service.success('ok');
      service.info('i');
      service.error('bad');
      expect(open.mock.calls.map(([, , config]) => config?.panelClass)).toEqual([['vs-snack--success'], ['vs-snack--info'], ['vs-snack--error']]);
    });
  });

  describe('ThemeService', () => {
    it('defaults to dark, toggles and persists', () => {
      const store = new MemoryStore();
      TestBed.configureTestingModule({ providers: provideTestDefaults({ storage: store }) });
      const theme = TestBed.inject(ThemeService);
      TestBed.tick();
      expect(theme.mode()).toBe('dark');
      expect(document.documentElement.classList.contains('vs-light')).toBe(false);
      theme.toggle();
      TestBed.tick();
      expect(document.documentElement.classList.contains('vs-light')).toBe(true);
      expect(store.getItem('vini_scrobbler:theme')).toContain('light');
      theme.toggle();
      TestBed.tick();
    });
  });

  describe('PtBrDateAdapter', () => {
    let adapter: PtBrDateAdapter;
    beforeEach(() => {
      TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideNativeDateAdapter(), PtBrDateAdapter] });
      adapter = TestBed.inject(PtBrDateAdapter);
    });

    it('parses quick time typing without the colon', () => {
      const hm = (value: string): [number, number] | null => {
        const date = adapter.parseTime(value, null);
        return date && adapter.isValid(date) ? [date.getHours(), date.getMinutes()] : null;
      };
      expect(hm('800')).toEqual([8, 0]);
      expect(hm('1735')).toEqual([17, 35]);
      expect(hm('0005')).toEqual([0, 5]);
      expect(hm('8')).toEqual([8, 0]);
      expect(hm('17')).toEqual([17, 0]);
      expect(hm('17h35')).toEqual([17, 35]);
      expect(hm('8h')).toEqual([8, 0]);
      expect(hm('17.35')).toEqual([17, 35]);
      expect(hm(' 930 ')).toEqual([9, 30]);
      // Native formats keep working.
      expect(hm('17:35')).toEqual([17, 35]);
      // Out of range or incomplete: invalid until the user finishes typing.
      expect(hm('2460')).toBeNull();
      expect(hm('173')).toBeNull();
      expect(hm('99')).toBeNull();
      expect(adapter.parseTime('', null)).toBeNull();
    });

    it('parses dd/MM/yyyy', () => {
      const date = adapter.parse('05/01/2025', null)!;
      expect([date.getDate(), date.getMonth(), date.getFullYear()]).toEqual([5, 0, 2025]);
    });

    it('rejects impossible and partial dates and defers non-string values', () => {
      expect(adapter.isValid(adapter.parse('31/02/2025', null)!)).toBe(false);
      // Partial input must not become a made-up date (native parsing reads "1" as 01/01/2001).
      expect(adapter.isValid(adapter.parse('1', null)!)).toBe(false);
      expect(adapter.isValid(adapter.parse('05/12', null)!)).toBe(false);
      expect(adapter.parse('', null)).toBeNull();
      expect(adapter.parse('   ', null)).toBeNull();
      expect(adapter.parse(1_700_000_000_000, null)).toEqual(new Date(1_700_000_000_000));
    });
  });
});
