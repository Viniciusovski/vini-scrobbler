import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { APP_CONFIG } from '@core/config/app-config';
import { AppError } from '@core/errors/app-error';
import { SKIP_SESSION_EXPIRED } from '@core/http/http-context';
import { Observable, catchError, map, of, throwError } from 'rxjs';
import type { AuthUser } from '../domain/auth.models';
import { AuthRepository } from '../domain/auth.repository';

@Injectable()
export class HttpAuthRepository extends AuthRepository {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${inject(APP_CONFIG).apiBaseUrl}/auth`;

  getCurrentUser(): Observable<AuthUser | null> {
    return this.http
      .get<AuthUser>(`${this.baseUrl}/me`, { context: new HttpContext().set(SKIP_SESSION_EXPIRED, true) })
      .pipe(
        catchError((error: unknown) => (error instanceof AppError && error.kind === 'unauthorized' ? of(null) : throwError(() => error))),
      );
  }

  logout(): Observable<void> {
    return this.http.post(`${this.baseUrl}/logout`, null, { observe: 'response' }).pipe(map(() => undefined));
  }

  buildLoginUrl(returnUrl: string): string {
    return `${this.baseUrl}/login?returnUrl=${encodeURIComponent(returnUrl)}`;
  }
}
