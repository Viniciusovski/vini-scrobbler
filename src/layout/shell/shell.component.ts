import { BreakpointObserver } from '@angular/cdk/layout';
import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatPaginatorIntl } from '@angular/material/paginator';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { PtBrPaginatorIntl } from '@core/i18n/pt-br-paginator-intl';
import { ThemeService } from '@core/theme/theme.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { filter, map } from 'rxjs';

export interface NavItem {
  readonly path: string;
  readonly label: string;
  readonly icon: string;
  readonly hint: string;
}

/** Below this width the side menu becomes an overlay drawer. */
export const COMPACT_LAYOUT_QUERY = '(max-width: 959px)';

@Component({
  selector: 'vs-shell',
  imports: [
    DecimalPipe,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
    MatListModule,
    MatMenuModule,
    MatSidenavModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Provided here (lazy shell) rather than in app.config so the paginator stays out of the initial bundle.
  providers: [{ provide: MatPaginatorIntl, useClass: PtBrPaginatorIntl }],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent {
  protected readonly auth = inject(AuthFacade);
  protected readonly theme = inject(ThemeService);

  protected readonly compact = toSignal(
    inject(BreakpointObserver)
      .observe(COMPACT_LAYOUT_QUERY)
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  /** Only meaningful in compact mode; on wide screens the menu is always visible. */
  protected readonly drawerOpen = signal(false);
  protected readonly sidenavOpened = computed(() => !this.compact() || this.drawerOpen());

  protected readonly initial = computed(() => this.auth.displayName().charAt(0).toUpperCase() || '?');
  protected readonly nav: readonly NavItem[] = [
    { path: '/scrobble', label: 'Scrobbler', icon: 'library_add', hint: 'Scrobbles manuais' },
    { path: '/albums', label: 'Album Scrobbler', icon: 'album', hint: 'Discografias e álbuns' },
    { path: '/spotify', label: 'Spotify Playlist Scrobbler', icon: 'queue_music', hint: 'Scrobbles a partir de playlists' },
  ];

  constructor() {
    // Close the drawer after navigating on small screens.
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.drawerOpen.set(false));
  }

  protected toggleDrawer(): void {
    this.drawerOpen.update((open) => !open);
  }

  protected logout(): void {
    void this.auth.logout();
  }
}
