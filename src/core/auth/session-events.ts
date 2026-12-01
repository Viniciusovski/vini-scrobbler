import { Injectable } from '@angular/core';
import { type Observable, Subject } from 'rxjs';

/**
 * Decouples the HTTP layer (core) from the auth feature: interceptors announce that the
 * session expired, the auth facade reacts. Avoids a core → feature dependency and DI cycles.
 */
@Injectable({ providedIn: 'root' })
export class SessionEvents {
  private readonly expiredSubject = new Subject<void>();
  readonly expired$: Observable<void> = this.expiredSubject.asObservable();

  notifyExpired(): void {
    this.expiredSubject.next();
  }
}
