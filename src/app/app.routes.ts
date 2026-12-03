import { inject } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { anonymousGuard, authGuard } from '@features/auth/guards/auth.guards';

/** Every page is lazy-loaded; the shell is only built for authenticated users. */
export const routes: Routes = [
  {
    path: 'login',
    canActivate: [anonymousGuard],
    title: 'Entrar · vini_scrobbler',
    loadComponent: () => import('@features/auth/pages/login/login.page').then((m) => m.LoginPage),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('@layout/shell/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'scrobble' },
      {
        path: 'scrobble',
        title: 'Scrobbler · vini_scrobbler',
        loadComponent: () => import('@features/scrobbler/pages/scrobbler.page').then((m) => m.ScrobblerPage),
      },
      {
        path: 'albums',
        title: 'Album Scrobbler · vini_scrobbler',
        loadComponent: () => import('@features/album-scrobbler/pages/album-scrobbler.page').then((m) => m.AlbumScrobblerPage),
      },
      {
        path: 'spotify',
        title: 'Spotify Playlist Scrobbler · vini_scrobbler',
        loadComponent: () => import('@features/spotify-playlist/pages/spotify-playlist.page').then((m) => m.SpotifyPlaylistPage),
      },
    ],
  },
  // The old /history page now lives in the "Histórico de scrobbles" tab of the scrobbler.
  { path: 'history', redirectTo: () => inject(Router).createUrlTree(['/scrobble'], { queryParams: { tab: 'historico' } }) },
  { path: '**', redirectTo: '' },
];
