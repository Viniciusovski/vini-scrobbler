import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { PAGE_NAVIGATOR } from '@core/browser/browser.tokens';
import { SessionEvents } from '@core/auth/session-events';
import { toAppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { NotificationService } from '@core/notifications/notification.service';
import { firstValueFrom } from 'rxjs';
import type { AuthStatus, AuthUser } from '../domain/auth.models';
import { AuthRepository } from '../domain/auth.repository';

interface AuthState {
  readonly status: AuthStatus;
  readonly user: AuthUser | null;
  /** Set when the session could not be checked (e.g. BFF offline). */
  readonly error: string | null;
}

/**
 * Facade: the single entry point the UI uses for authentication.
 * State is held in signals; side effects (HTTP, navigation) stay here, out of components.
 */
@Injectable({ providedIn: 'root' })
export class AuthFacade {
  private readonly repository = inject(AuthRepository);
  private readonly router = inject(Router);
  private readonly navigator = inject(PAGE_NAVIGATOR);
  private readonly notifications = inject(NotificationService);
  private readonly logger = inject(Logger);

  private readonly state = signal<AuthState>({ status: 'unknown', user: null, error: null });

  readonly status = computed(() => this.state().status);
  readonly user = computed(() => this.state().user);
  readonly error = computed(() => this.state().error);
  readonly isAuthenticated = computed(() => this.state().status === 'authenticated');
  readonly displayName = computed(() => {
    const user = this.state().user;
    return user ? (user.realName ?? user.name) : '';
  });

  constructor() {
    inject(SessionEvents)
      .expired$.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => this.handleSessionExpired());
  }

  /** Resolves the session once at startup (called from provideAppInitializer). */
  async init(): Promise<void> {
    try {
      const user = await firstValueFrom(this.repository.getCurrentUser());
      this.state.set({ status: user ? 'authenticated' : 'anonymous', user, error: null });
    } catch (error) {
      const appError = toAppError(error);
      this.logger.warn('Could not resolve session', { kind: appError.kind });
      this.state.set({ status: 'anonymous', user: null, error: appError.message });
    }
  }

  login(returnUrl = '/scrobble'): void {
    this.navigator.assign(this.repository.buildLoginUrl(returnUrl));
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.repository.logout());
    } catch (error) {
      // The cookie may already be gone; logging out locally is still correct.
      this.logger.warn('Logout request failed', { message: toAppError(error).message });
    }
    this.state.set({ status: 'anonymous', user: null, error: null });
    await this.router.navigate(['/login']);
  }

  private handleSessionExpired(): void {
    if (this.state().status !== 'authenticated') return;
    this.state.set({ status: 'anonymous', user: null, error: null });
    this.notifications.error('Sua sessão do Last.fm expirou. Conecte-se novamente.');
    void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
  }
}
