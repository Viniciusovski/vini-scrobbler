import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, inject, input, signal, viewChild, type OnInit } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NotificationService } from '@core/notifications/notification.service';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { minuteAfter } from '@shared/utils/time.utils';
import { RecentScrobblesFacade } from '../application/recent-scrobbles.facade';
import { ScrobblerFacade } from '../application/scrobbler.facade';
import { RecentScrobblesComponent } from '../components/recent-scrobbles/recent-scrobbles.component';
import { ScrobbleFormComponent } from '../components/scrobble-form/scrobble-form.component';
import { ScrobblePreviewComponent } from '../components/scrobble-preview/scrobble-preview.component';
import { SubmissionProgressComponent } from '../components/submission-progress/submission-progress.component';
import type { RecentScrobble, ScrobblePlanRequest } from '../domain/scrobble.models';

/** Container (smart) component: wires the facade to presentational components. */
@Component({
  selector: 'vs-scrobbler-page',
  imports: [
    DecimalPipe,
    MatButtonModule,
    MatIconModule,
    MatTabsModule,
    MatTooltipModule,
    ScrobbleFormComponent,
    ScrobblePreviewComponent,
    SubmissionProgressComponent,
    RecentScrobblesComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './scrobbler.page.html',
  styleUrl: './scrobbler.page.scss',
})
export class ScrobblerPage implements OnInit {
  protected readonly facade = inject(ScrobblerFacade);
  protected readonly recent = inject(RecentScrobblesFacade);
  private readonly form = viewChild.required(ScrobbleFormComponent);
  private readonly formElement = viewChild.required(ScrobbleFormComponent, { read: ElementRef });

  /** `?tab=historico` opens the "Histórico de scrobbles" tab (bound via withComponentInputBinding). */
  readonly tab = input<string>();

  /** 0 = Fila, 1 = Histórico de scrobbles. */
  protected readonly activeTab = signal(0);

  ngOnInit(): void {
    if (this.tab() === 'historico') this.onTabChange(1);
  }
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);

  protected onQueued(request: ScrobblePlanRequest): void {
    const plan = this.facade.addToQueue(request);
    if (!plan.valid) return;
    this.notifications.success(`${plan.items.length} scrobble(s) adicionados à prévia.`);
    const last = plan.items.at(-1);
    if (last) this.form().suggestStart(minuteAfter(last.timestamp + last.durationSeconds));
  }

  protected async submit(): Promise<void> {
    const summary = await this.facade.submit();
    // New plays should show up next time the history tab is opened.
    if (summary.accepted > 0 && this.recent.loaded()) this.recent.load();
    if (summary.cancelled) {
      this.notifications.info(`Envio cancelado. ${summary.accepted} scrobble(s) aceitos antes do cancelamento.`);
    } else if (summary.failed === 0 && summary.ignored === 0 && summary.notSent === 0) {
      this.notifications.success(`${summary.accepted} scrobble(s) enviados ao Last.fm!`);
    } else {
      this.notifications.error(`Envio finalizado: ${summary.accepted} aceitos, ${summary.ignored} ignorados, ${summary.failed} com falha.`);
    }
  }

  protected onTabChange(index: number): void {
    this.activeTab.set(index);
    // The history is only fetched when the user actually opens the tab.
    if (index === 1) this.recent.ensureLoaded();
  }

  /** "Copiar para o editor": brings an already scrobbled track back into the form. */
  protected copyToEditor(item: RecentScrobble): void {
    if (this.facade.isSubmitting()) {
      this.notifications.info('Aguarde o envio terminar para editar outra faixa.');
      return;
    }
    this.form().prefill({ artist: item.artist, track: item.track, album: item.album });
    (this.formElement().nativeElement as HTMLElement).scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    this.notifications.success(`"${item.track}" copiada para o editor.`);
  }

  protected clearHistory(): void {
    this.confirm
      .confirm({
        title: 'Limpar histórico de scrobbles',
        message: 'Remover os registros dos envios feitos por este app? Os scrobbles continuam na sua conta do Last.fm.',
        confirmLabel: 'Limpar',
        destructive: true,
      })
      .subscribe((confirmed) => {
        if (confirmed) this.recent.clear();
      });
  }

  protected clearAll(): void {
    this.confirm
      .confirm({ title: 'Limpar prévia', message: `Remover os ${this.facade.counts().total} itens da prévia?`, confirmLabel: 'Limpar', destructive: true })
      .subscribe((confirmed) => {
        if (confirmed) this.facade.clearQueue();
      });
  }
}
