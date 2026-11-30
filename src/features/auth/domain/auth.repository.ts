import type { Observable } from 'rxjs';
import type { AuthUser } from './auth.models';

/**
 * Port (Clean Architecture) for authentication. The application layer depends on this
 * abstraction; `HttpAuthRepository` is the adapter bound in app.config.ts.
 */
export abstract class AuthRepository {
  /** Emits the current user, or `null` when there is no valid session. */
  abstract getCurrentUser(): Observable<AuthUser | null>;
  abstract logout(): Observable<void>;
  /** URL that starts the Last.fm web-auth flow (full-page navigation). */
  abstract buildLoginUrl(returnUrl: string): string;
}
