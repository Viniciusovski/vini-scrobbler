import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ThemeService } from '@core/theme/theme.service';
import { AuthFacade } from '@features/auth/application/auth.facade';

@Component({
  selector: 'vs-shell',
  imports: [DecimalPipe, RouterOutlet, RouterLink, RouterLinkActive, MatToolbarModule, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent {
  protected readonly auth = inject(AuthFacade);
  protected readonly theme = inject(ThemeService);

  protected readonly initial = computed(() => this.auth.displayName().charAt(0).toUpperCase() || '?');
  protected readonly nav = [
    { path: '/scrobble', label: 'Scrobbler', icon: 'library_add' },
    { path: '/history', label: 'Histórico', icon: 'history' },
  ] as const;

  protected logout(): void {
    void this.auth.logout();
  }
}
