import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NotificationService } from '@core/notifications/notification.service';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { ScrobblerFacade } from '../application/scrobbler.facade';
import { ScrobbleFormComponent } from '../components/scrobble-form/scrobble-form.component';
import { ScrobblePreviewComponent } from '../components/scrobble-preview/scrobble-preview.component';
import { SubmissionProgressComponent } from '../components/submission-progress/submission-progress.component';
import type { ScrobblePlanRequest } from '../domain/scrobble.models';

/** Container (smart) component: wires the facade to presentational components. */
@Component({
  selector: 'vs-scrobbler-page',
  imports: [DecimalPipe, MatButtonModule, MatIconModule, MatTooltipModule, ScrobbleFormComponent, ScrobblePreviewComponent, SubmissionProgressComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './scrobbler.page.html',
  styleUrl: './scrobbler.page.scss',
})
export class ScrobblerPage {
  protected readonly facade = inject(ScrobblerFacade);
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);

  protected onQueued(request: ScrobblePlanRequest): void {
    const plan = this.facade.addToQueue(request);
    if (plan.valid) this.notifications.success(`${plan.items.length} scrobble(s) adicionados à prévia.`);
  }

  protected async submit(): Promise<void> {
    const summary = await this.facade.submit();
    if (summary.cancelled) {
      this.notifications.info(`Envio cancelado. ${summary.accepted} scrobble(s) aceitos antes do cancelamento.`);
    } else if (summary.failed === 0 && summary.ignored === 0 && summary.notSent === 0) {
      this.notifications.success(`${summary.accepted} scrobble(s) enviados ao Last.fm!`);
    } else {
      this.notifications.error(`Envio finalizado: ${summary.accepted} aceitos, ${summary.ignored} ignorados, ${summary.failed} com falha.`);
    }
  }

  protected clearAll(): void {
    this.confirm
      .confirm({ title: 'Limpar prévia', message: `Remover os ${this.facade.counts().total} itens da prévia?`, confirmLabel: 'Limpar', destructive: true })
      .subscribe((confirmed) => {
        if (confirmed) this.facade.clearQueue();
      });
  }
}
