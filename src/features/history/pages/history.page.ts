import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { EmptyStateComponent } from '@shared/ui/empty-state/empty-state.component';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import { StatusBadgeComponent } from '@shared/ui/status-badge/status-badge.component';
import { HistoryFacade } from '../application/history.facade';

@Component({
  selector: 'vs-history-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    MatButtonModule,
    MatExpansionModule,
    MatIconModule,
    MatTooltipModule,
    EmptyStateComponent,
    SkeletonComponent,
    StatusBadgeComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './history.page.html',
  styleUrl: './history.page.scss',
})
export class HistoryPage {
  protected readonly history = inject(HistoryFacade);
  private readonly confirm = inject(ConfirmService);

  protected clearAll(): void {
    this.confirm
      .confirm({
        title: 'Limpar histórico',
        message: 'Remover todos os registros deste navegador? Os scrobbles no Last.fm não são afetados.',
        confirmLabel: 'Limpar',
        destructive: true,
      })
      .subscribe((confirmed) => {
        if (confirmed) this.history.clear();
      });
  }

  protected remove(id: string, event: Event): void {
    event.stopPropagation();
    this.history.remove(id);
  }
}
