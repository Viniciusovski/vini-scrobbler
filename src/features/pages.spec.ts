import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideNativeDateAdapter } from '@angular/material/core';
import { Router, provideRouter } from '@angular/router';
import { NotificationService } from '@core/notifications/notification.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { LoginPage } from '@features/auth/pages/login/login.page';
import { HistoryFacade } from '@features/history/application/history.facade';
import { ScrobblerFacade } from '@features/scrobbler/application/scrobbler.facade';
import { ScrobblerPage } from '@features/scrobbler/pages/scrobbler.page';
import { BreakpointObserver } from '@angular/cdk/layout';
import { waitFor } from '@testing-library/angular';
import { COMPACT_LAYOUT_QUERY, ShellComponent } from '@layout/shell/shell.component';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { createLastFmMock, unavailableError, type LastFmMock } from '@testing/lastfm-api.mock';
import { FakeNavigator, provideTestDefaults } from '@testing/test-providers';
import { NEVER, of } from 'rxjs';
import { App } from '../app/app';

describe('pages', () => {
  let mock: LastFmMock;
  let notifications: jest.Mocked<NotificationService>;
  let confirm: jest.Mocked<ConfirmService>;
  let navigator: FakeNavigator;

  const setup = async (signedIn = true) => {
    mock = createLastFmMock();
    if (!signedIn) mock.auth.user = null;
    navigator = new FakeNavigator();
    notifications = { success: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as jest.Mocked<NotificationService>;
    confirm = { confirm: jest.fn() } as unknown as jest.Mocked<ConfirmService>;
    confirm.confirm.mockReturnValue(of(true));
    await TestBed.configureTestingModule({
      providers: [
        ...provideTestDefaults({ navigator }),
        provideRouter([{ path: '**', children: [] }]),
        provideNativeDateAdapter(),
        ...mock.providers,
        { provide: NotificationService, useValue: notifications },
        { provide: ConfirmService, useValue: confirm },
      ],
    }).compileComponents();
    await TestBed.inject(AuthFacade).init();
    TestBed.tick();
  };

  const render = async <T>(fixture: ComponentFixture<T>) => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  const button = (fixture: ComponentFixture<unknown>, text: string) =>
    Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button, a')).find((b) => b.textContent?.includes(text));

  const queue = (quantity: number) =>
    TestBed.inject(ScrobblerFacade).addToQueue({
      artist: 'Metallica',
      track: 'One',
      album: null,
      albumArtist: null,
      anchor: new Date(2025, 0, 9, 10),
      quantity,
      durationSeconds: 400,
      gapSeconds: 0,
      mode: 'forward',
    });

  describe('LoginPage', () => {
    beforeEach(() => setup(false));

    it('redirects to Last.fm with the return URL', async () => {
      const fixture = TestBed.createComponent(LoginPage);
      fixture.componentRef.setInput('returnUrl', '/history');
      await render(fixture);
      button(fixture, 'Conectar com Last.fm')!.click();
      await render(fixture);
      expect(navigator.visited).toEqual(['/api/auth/login?returnUrl=%2Fhistory']);
      expect(button(fixture, 'Redirecionando')!.disabled).toBe(true);
    });

    it('explains known and unknown auth errors', async () => {
      const fixture = TestBed.createComponent(LoginPage);
      fixture.componentRef.setInput('authError', 'denied');
      await render(fixture);
      expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('não foi autorizado');
      fixture.componentRef.setInput('authError', 'whatever');
      await render(fixture);
      expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('Não foi possível');
      fixture.componentRef.setInput('authError', undefined);
      await render(fixture);
      expect(fixture.nativeElement.querySelector('[role=alert]')).toBeNull();
    });
  });

  describe('ScrobblerPage', () => {
    beforeEach(() => setup());

    it('suggests the minute after the last queued play, only while the page is open', async () => {
      const timeOf = (fixture: { nativeElement: HTMLElement }) =>
        (fixture.nativeElement.querySelector('input[formcontrolname="time"]') as HTMLInputElement).value;
      const fixture = TestBed.createComponent(ScrobblerPage);
      await render(fixture);
      const defaultTime = timeOf(fixture);

      // 1 play starting at 01:00 lasting 33 min → ends 01:33 → next suggestion 01:34.
      (fixture.componentInstance as unknown as { onQueued: (r: unknown) => void }).onQueued({
        artist: 'Metallica',
        track: 'One',
        album: null,
        albumArtist: null,
        anchor: new Date(2025, 0, 10, 1, 0),
        quantity: 1,
        durationSeconds: 33 * 60,
        gapSeconds: 0,
        mode: 'forward',
      });
      await render(fixture);
      expect(timeOf(fixture)).toMatch(/\b0?1:34\b/); // "01:34" in pt-BR, "1:34 AM" in the test locale
      const date = (fixture.nativeElement.querySelector('input[formcontrolname="date"]') as HTMLInputElement).value;
      expect(date).toContain('2025');

      // Leaving and coming back: default time again (nothing is stored).
      fixture.destroy();
      const again = TestBed.createComponent(ScrobblerPage);
      await render(again);
      expect(timeOf(again)).toBe(defaultTime);
    });

    it('queues scrobbles, submits them and reports success', async () => {
      const fixture = TestBed.createComponent(ScrobblerPage);
      await render(fixture);
      expect(fixture.nativeElement.textContent).toContain('A prévia está vazia');

      queue(3);
      await render(fixture);
      expect(fixture.nativeElement.textContent).toContain('3 scrobble(s) na fila');
      button(fixture, 'Enviar 3 scrobble(s)')!.click();
      await render(fixture);
      await new Promise((r) => setTimeout(r, 10));
      await render(fixture);
      expect(notifications.success).toHaveBeenCalledWith('3 scrobble(s) enviados ao Last.fm!');
      expect(fixture.nativeElement.textContent).toContain('Envio concluído');
      expect(TestBed.inject(HistoryFacade).entries().length).toBe(1);

      button(fixture, 'Limpar enviados')!.click();
      await render(fixture);
      expect(TestBed.inject(ScrobblerFacade).items().length).toBe(0);
    });

    it('adds via the form handler and shows plan issues', async () => {
      const fixture = TestBed.createComponent(ScrobblerPage);
      await render(fixture);
      const page = fixture.componentInstance as unknown as { onQueued(r: unknown): void };
      page.onQueued({
        artist: 'A',
        track: 'B',
        album: null,
        albumArtist: null,
        anchor: new Date(2024, 11, 1),
        quantity: 2,
        durationSeconds: 200,
        gapSeconds: 0,
        mode: 'forward',
      });
      await render(fixture);
      expect(notifications.success).toHaveBeenCalledWith('2 scrobble(s) adicionados à prévia.');
      expect(fixture.nativeElement.querySelector('.issues').textContent).toContain('14 dias');
      button(fixture, 'Dispensar')!.click();
      await render(fixture);
      expect(fixture.nativeElement.querySelector('.issues')).toBeNull();
    });

    it('reports partial failures and offers to resend', async () => {
      mock.scrobbles.failNext(unavailableError()).failNext(unavailableError()).failNext(unavailableError());
      const fixture = TestBed.createComponent(ScrobblerPage);
      queue(2);
      await render(fixture);
      button(fixture, 'Enviar')!.click();
      await waitFor(() => expect(notifications.error).toHaveBeenCalled());
      await render(fixture);
      expect(button(fixture, 'Reenviar 2 com falha')).toBeTruthy();
    });

    it('can cancel and clear the queue after confirmation', async () => {
      mock.scrobbles.next(() => NEVER);
      const fixture = TestBed.createComponent(ScrobblerPage);
      queue(2);
      await render(fixture);
      button(fixture, 'Enviar')!.click();
      await render(fixture);
      button(fixture, 'Cancelar')!.click();
      await new Promise((r) => setTimeout(r, 10));
      await render(fixture);
      expect(notifications.info).toHaveBeenCalled();

      (fixture.nativeElement.querySelector('button[aria-label="Limpar prévia"]') as HTMLButtonElement).click();
      await render(fixture);
      expect(confirm.confirm).toHaveBeenCalled();
      expect(TestBed.inject(ScrobblerFacade).items().length).toBe(0);
    });
  });

  describe('ShellComponent', () => {
    beforeEach(() => setup());

    it('shows navigation, the user and toggles the theme', async () => {
      const fixture = TestBed.createComponent(ShellComponent);
      await render(fixture);
      const text = fixture.nativeElement.textContent as string;
      expect(text).toContain('Scrobbler');
      expect(text).toContain('Spotify Playlist Scrobbler');
      expect(text).toContain('vini');
      expect(fixture.nativeElement.querySelector('.skip-link').getAttribute('href')).toBe('#main-content');
      expect(fixture.nativeElement.querySelector('.fallback').textContent).toBe('V');

      (fixture.nativeElement.querySelector('button[aria-label="Ativar tema claro"]') as HTMLButtonElement).click();
      await render(fixture);
      expect(fixture.nativeElement.querySelector('button[aria-label="Ativar tema escuro"]')).toBeTruthy();
    });

    it('lists the Spotify Playlist Scrobbler in the side menu', async () => {
      const fixture = TestBed.createComponent(ShellComponent);
      await render(fixture);
      const links = Array.from<HTMLAnchorElement>(fixture.nativeElement.querySelectorAll('nav[aria-label="Principal"] a'));
      expect(links.map((a) => a.getAttribute('href'))).toEqual(['/scrobble', '/albums', '/spotify']);
      expect(links[2]!.textContent).toContain('Spotify Playlist Scrobbler');
      // Wide layout: the menu is always visible and there is no hamburger.
      expect(fixture.nativeElement.querySelector('.menu-toggle')).toBeNull();
    });

    it('turns the side menu into a drawer on small screens', async () => {
      const breakpoints = TestBed.inject(BreakpointObserver);
      jest.spyOn(breakpoints, 'observe').mockReturnValue(of({ matches: true, breakpoints: { [COMPACT_LAYOUT_QUERY]: true } }));
      const fixture = TestBed.createComponent(ShellComponent);
      await render(fixture);
      const toggle = fixture.nativeElement.querySelector('.menu-toggle') as HTMLButtonElement;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      toggle.click();
      await render(fixture);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      await TestBed.inject(Router).navigateByUrl('/anything');
      await render(fixture);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    });

    it('logs out from the user menu', async () => {
      const router = TestBed.inject(Router);
      jest.spyOn(router, 'navigate').mockResolvedValue(true);
      const fixture = TestBed.createComponent(ShellComponent);
      await render(fixture);
      (fixture.nativeElement.querySelector('button.user') as HTMLButtonElement).click();
      await render(fixture);
      (document.querySelector('.mat-mdc-menu-panel button') as HTMLButtonElement | null)?.click();
      await render(fixture);
      expect(mock.auth.logoutCalls).toBe(1);
    });
  });

  describe('App', () => {
    beforeEach(() => setup());
    it('renders the router outlet', async () => {
      const fixture = TestBed.createComponent(App);
      await render(fixture);
      expect(fixture.nativeElement.querySelector('router-outlet')).toBeTruthy();
    });
  });
});
