import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, provideRouter, type RouterStateSnapshot, type UrlTree } from '@angular/router';
import { SessionEvents } from '@core/auth/session-events';
import { AppError } from '@core/errors/app-error';
import { NotificationService } from '@core/notifications/notification.service';
import { createLastFmMock, LASTFM_FIXTURES, type LastFmMock } from '@testing/lastfm-api.mock';
import { bffError, provideHttpTesting } from '@testing/http-testing';
import { FakeNavigator, provideTestDefaults } from '@testing/test-providers';
import { firstValueFrom, throwError } from 'rxjs';
import { AuthFacade } from './application/auth.facade';
import { HttpAuthRepository } from './data/http-auth.repository';
import { anonymousGuard, authGuard } from './guards/auth.guards';

describe('auth feature', () => {
  describe('AuthFacade', () => {
    let facade: AuthFacade;
    let mock: LastFmMock;
    let navigator: FakeNavigator;
    let router: Router;
    let notifications: jest.Mocked<NotificationService>;

    beforeEach(() => {
      mock = createLastFmMock();
      navigator = new FakeNavigator();
      notifications = { success: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as jest.Mocked<NotificationService>;
      TestBed.configureTestingModule({
        providers: [...provideTestDefaults({ navigator }), provideRouter([]), ...mock.providers, { provide: NotificationService, useValue: notifications }],
      });
      facade = TestBed.inject(AuthFacade);
      router = TestBed.inject(Router);
      jest.spyOn(router, 'navigate').mockResolvedValue(true);
    });

    it('starts unknown and becomes authenticated after init', async () => {
      expect(facade.status()).toBe('unknown');
      await facade.init();
      expect(facade.isAuthenticated()).toBe(true);
      expect(facade.user()).toEqual(LASTFM_FIXTURES.user);
      expect(facade.displayName()).toBe('Vinicius');
    });

    it('falls back to the username when there is no real name', async () => {
      mock.auth.user = { ...LASTFM_FIXTURES.user, realName: null };
      await facade.init();
      expect(facade.displayName()).toBe('vini');
    });

    it('is anonymous without a session', async () => {
      mock.auth.user = null;
      await facade.init();
      expect(facade.status()).toBe('anonymous');
      expect(facade.displayName()).toBe('');
      expect(facade.error()).toBeNull();
    });

    it('is anonymous with an error message when the BFF is unreachable', async () => {
      mock.auth.failWith = new AppError('network', 'Sem conexão');
      await facade.init();
      expect(facade.status()).toBe('anonymous');
      expect(facade.error()).toBe('Sem conexão');
    });

    it('starts the Last.fm web-auth redirect', () => {
      facade.login('/history');
      expect(navigator.visited).toEqual(['/api/auth/login?returnUrl=%2Fhistory']);
    });

    it('logs out and goes to /login even if the request fails', async () => {
      await facade.init();
      jest.spyOn(mock.auth, 'logout').mockReturnValue(throwError(() => new AppError('network', 'offline')));
      await facade.logout();
      expect(facade.status()).toBe('anonymous');
      expect(router.navigate).toHaveBeenCalledWith(['/login']);
    });

    it('logs out', async () => {
      await facade.init();
      await facade.logout();
      expect(mock.auth.logoutCalls).toBe(1);
      expect(facade.isAuthenticated()).toBe(false);
      expect(router.navigate).toHaveBeenCalledWith(['/login']);
    });

    it('reacts to session expiry broadcast by the HTTP layer', async () => {
      await facade.init();
      TestBed.inject(SessionEvents).notifyExpired();
      expect(facade.isAuthenticated()).toBe(false);
      expect(notifications.error).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/login'], expect.objectContaining({ queryParams: expect.any(Object) }));

      // A second notification while already anonymous is ignored.
      TestBed.inject(SessionEvents).notifyExpired();
      expect(notifications.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('HttpAuthRepository', () => {
    let repo: HttpAuthRepository;
    let http: HttpTestingController;

    beforeEach(() => {
      TestBed.configureTestingModule({ providers: [...provideTestDefaults(), ...provideHttpTesting(), HttpAuthRepository] });
      repo = TestBed.inject(HttpAuthRepository);
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it('returns the current user', async () => {
      const result = firstValueFrom(repo.getCurrentUser());
      const req = http.expectOne('/api/auth/me');
      expect(req.request.withCredentials).toBe(true);
      req.flush(LASTFM_FIXTURES.user);
      expect(await result).toEqual(LASTFM_FIXTURES.user);
    });

    it('maps 401 to null and rethrows other errors', async () => {
      const anonymous = firstValueFrom(repo.getCurrentUser());
      http.expectOne('/api/auth/me').flush(bffError('unauthenticated', 'no'), { status: 401, statusText: 'Unauthorized' });
      expect(await anonymous).toBeNull();

      const broken = firstValueFrom(repo.getCurrentUser());
      http.expectOne('/api/auth/me').flush(bffError('internal_error', 'boom'), { status: 500, statusText: 'Error' });
      await expect(broken).rejects.toBeInstanceOf(AppError);
    });

    it('logs out via POST', async () => {
      const result = firstValueFrom(repo.logout());
      const req = http.expectOne('/api/auth/logout');
      expect(req.request.method).toBe('POST');
      expect(req.request.headers.get('X-Requested-With')).toBe('vini-scrobbler');
      req.flush(null, { status: 204, statusText: 'No Content' });
      await result;
    });

    it('builds the login URL', () => {
      expect(repo.buildLoginUrl('/history?x=1')).toBe('/api/auth/login?returnUrl=%2Fhistory%3Fx%3D1');
    });
  });

  describe('guards', () => {
    let mock: LastFmMock;
    const run = (guard: typeof authGuard, url = '/history') =>
      TestBed.runInInjectionContext(() => guard(new ActivatedRouteSnapshot(), { url } as RouterStateSnapshot)) as boolean | UrlTree;

    beforeEach(() => {
      mock = createLastFmMock();
      TestBed.configureTestingModule({ providers: [...provideTestDefaults(), provideRouter([]), ...mock.providers] });
    });

    it('authGuard redirects anonymous users to /login with returnUrl', async () => {
      mock.auth.user = null;
      await TestBed.inject(AuthFacade).init();
      expect(TestBed.inject(Router).serializeUrl(run(authGuard) as UrlTree)).toBe('/login?returnUrl=%2Fhistory');
      expect(run(anonymousGuard)).toBe(true);
    });

    it('anonymousGuard sends signed-in users to /scrobble', async () => {
      await TestBed.inject(AuthFacade).init();
      expect(run(authGuard)).toBe(true);
      expect(TestBed.inject(Router).serializeUrl(run(anonymousGuard) as UrlTree)).toBe('/scrobble');
    });
  });
});
