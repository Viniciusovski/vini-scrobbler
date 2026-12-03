import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import localePt from '@angular/common/locales/pt';
import {
  ErrorHandler,
  LOCALE_ID,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  type ApplicationConfig,
} from '@angular/core';
import { DateAdapter, MAT_DATE_LOCALE, provideNativeDateAdapter } from '@angular/material/core';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';
import { MatIconRegistry } from '@angular/material/icon';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';
import { GlobalErrorHandler } from '@core/errors/global-error-handler';
import { apiInterceptor } from '@core/http/api.interceptor';
import { errorInterceptor } from '@core/http/error.interceptor';
import { loggingInterceptor } from '@core/http/logging.interceptor';
import { retryInterceptor } from '@core/http/retry.interceptor';
import { PtBrDateAdapter } from '@core/i18n/pt-br-date-adapter';
import { ThemeService } from '@core/theme/theme.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HttpAuthRepository } from '@features/auth/data/http-auth.repository';
import { AuthRepository } from '@features/auth/domain/auth.repository';
import { IndexedDbHistoryRepository } from '@features/history/data/indexed-db-history.repository';
import { HistoryRepository } from '@features/history/domain/history.repository';
import { HttpRecentScrobblesRepository, HttpScrobbleRepository, HttpTrackCatalogRepository } from '@features/scrobbler/data/http-scrobble.repository';
import { RecentScrobblesRepository, ScrobbleRepository, TrackCatalogRepository } from '@features/scrobbler/domain/scrobble.repository';
import { HttpSpotifyRepository } from '@features/spotify-playlist/data/http-spotify.repository';
import { SpotifyRepository } from '@features/spotify-playlist/domain/spotify.repository';
import { HttpAlbumCatalogRepository } from '@features/album-scrobbler/data/http-album-catalog.repository';
import { AlbumCatalogRepository } from '@features/album-scrobbler/domain/album-catalog.repository';
import { routes } from './app.routes';

registerLocaleData(localePt);

/**
 * Composition root. Ports (abstract repositories) are bound to adapters here, so swapping
 * an implementation (e.g. history storage, a mock API) never touches feature code.
 */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding(), withInMemoryScrolling({ scrollPositionRestoration: 'top' })),
    // Order matters: outermost first. retry sits closest to the backend so errors are
    // normalised only after every retry has been exhausted.
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor, loggingInterceptor, errorInterceptor, retryInterceptor])),

    { provide: ErrorHandler, useClass: GlobalErrorHandler },
    { provide: LOCALE_ID, useValue: 'pt-BR' },
    { provide: MAT_DATE_LOCALE, useValue: 'pt-BR' },
    provideNativeDateAdapter(),
    { provide: DateAdapter, useClass: PtBrDateAdapter },
    { provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline', subscriptSizing: 'dynamic' } },

    { provide: AuthRepository, useClass: HttpAuthRepository },
    { provide: ScrobbleRepository, useClass: HttpScrobbleRepository },
    { provide: TrackCatalogRepository, useClass: HttpTrackCatalogRepository },
    { provide: RecentScrobblesRepository, useClass: HttpRecentScrobblesRepository },
    { provide: SpotifyRepository, useClass: HttpSpotifyRepository },
    { provide: AlbumCatalogRepository, useClass: HttpAlbumCatalogRepository },
    // IndexedDB (large quota) with automatic localStorage fallback and migration.
    { provide: HistoryRepository, useExisting: IndexedDbHistoryRepository },

    provideAppInitializer(() => {
      inject(MatIconRegistry).setDefaultFontSetClass('material-symbols-outlined');
      inject(ThemeService); // applies the persisted theme before first paint
      return inject(AuthFacade).init();
    }),
  ],
};
