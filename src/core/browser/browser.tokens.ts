import { DOCUMENT } from '@angular/common';
import { InjectionToken, inject } from '@angular/core';

/** Current time source. Injected so time-dependent logic is deterministic in tests. */
export const CLOCK = new InjectionToken<() => Date>('CLOCK', {
  providedIn: 'root',
  factory: () => () => new Date(),
});

/** Full-page navigation (needed for the Last.fm consent redirect). */
export interface PageNavigator {
  assign(url: string): void;
}

export const PAGE_NAVIGATOR = new InjectionToken<PageNavigator>('PAGE_NAVIGATOR', {
  providedIn: 'root',
  factory: () => {
    const location = inject(DOCUMENT).defaultView?.location;
    return { assign: (url: string) => location?.assign(url) };
  },
});

export const ID_GENERATOR = new InjectionToken<() => string>('ID_GENERATOR', {
  providedIn: 'root',
  factory: () => {
    let counter = 0;
    return () =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  },
});
