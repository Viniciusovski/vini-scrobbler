import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { PAGE_NAVIGATOR } from '@core/browser/browser.tokens';
import { toAppError, type AppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { firstValueFrom } from 'rxjs';
import type { SpotifyConnection, SpotifyProfile } from '../domain/spotify.models';
import { SpotifyRepository } from '../domain/spotify.repository';

export type SpotifyConnectionStatus = 'unknown' | 'checking' | 'disconnected' | 'connected' | 'not-configured' | 'error';

interface State {
  readonly status: SpotifyConnectionStatus;
  readonly profile: SpotifyProfile | null;
  readonly error: string | null;
  readonly redirectUri?: string | null;
}

/**
 * Owns the state of the Spotify connection linked to the signed-in Last.fm account.
 *
 * The OAuth Authorization Code flow, token storage and automatic token refresh all happen in
 * the BFF; this service starts the flow (full-page redirect), reads the connection status and
 * reacts when the BFF reports that the Spotify grant is gone (`spotify_unauthenticated`).
 */
@Injectable({ providedIn: 'root' })
export class SpotifyAuthService {
  private readonly repository = inject(SpotifyRepository);
  private readonly navigator = inject(PAGE_NAVIGATOR);
  private readonly logger = inject(Logger);
  private readonly auth = inject(AuthFacade);

  private readonly state = signal<State>({ status: 'unknown', profile: null, error: null });

  readonly status = computed(() => this.state().status);
  readonly profile = computed(() => this.state().profile);
  readonly error = computed(() => this.state().error);
  readonly redirectUri = computed(() => this.state().redirectUri ?? null);
  readonly isConnected = computed(() => this.state().status === 'connected');
  readonly isConfigured = computed(() => this.state().status !== 'not-configured');

  constructor() {
    // A different Last.fm account means a different (or no) linked Spotify account.
    effect(() => {
      this.auth.user();
      untracked(() => this.state.set({ status: 'unknown', profile: null, error: null }));
    });
  }

  /** Reads the connection status from the BFF (cheap: the BFF does not call Spotify). */
  async refresh(): Promise<SpotifyConnectionStatus> {
    this.state.update((s) => ({ ...s, status: 'checking', error: null }));
    try {
      const connection = await firstValueFrom(this.repository.getConnection());
      this.apply(connection);
    } catch (error) {
      const appError = toAppError(error);
      this.logger.warn('Could not read the Spotify connection', { kind: appError.kind, code: appError.code });
      this.state.set({ status: 'error', profile: null, error: appError.message });
    }
    return this.state().status;
  }

  /** Starts the OAuth flow; the browser leaves the SPA and comes back to `returnUrl`. */
  connect(returnUrl = '/spotify'): void {
    this.navigator.assign(this.repository.buildConnectUrl(returnUrl));
  }

  async disconnect(): Promise<void> {
    try {
      await firstValueFrom(this.repository.disconnect());
    } catch (error) {
      // Forgetting the connection locally is still the right outcome.
      this.logger.warn('Spotify disconnect request failed', { message: toAppError(error).message });
    }
    this.state.set({ status: 'disconnected', profile: null, error: null });
  }

  /** Call with any error from a Spotify request: returns true when it means "reconnect". */
  handleError(error: AppError): boolean {
    if (error.code === 'spotify_unauthenticated') {
      this.state.update((s) => ({ ...s, status: 'disconnected', profile: null, error: error.message }));
      return true;
    }
    if (error.code === 'spotify_not_configured') {
      this.state.set({ status: 'not-configured', profile: null, error: null });
      return true;
    }
    return false;
  }

  private apply(connection: SpotifyConnection): void {
    const redirectUri = connection.redirectUri ?? null;
    if (!connection.configured) this.state.set({ status: 'not-configured', profile: null, error: null, redirectUri });
    else if (connection.connected && connection.profile) this.state.set({ status: 'connected', profile: connection.profile, error: null, redirectUri });
    else this.state.set({ status: 'disconnected', profile: null, error: null, redirectUri });
  }
}
