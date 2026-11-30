import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { AuthFacade } from '../application/auth.facade';

/** Protects pages that need a Last.fm session; remembers where the user wanted to go. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthFacade);
  return auth.isAuthenticated() ? true : inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** Keeps signed-in users away from the login page. */
export const anonymousGuard: CanActivateFn = () => {
  const auth = inject(AuthFacade);
  return auth.isAuthenticated() ? inject(Router).createUrlTree(['/scrobble']) : true;
};
