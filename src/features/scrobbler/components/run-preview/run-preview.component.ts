import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import type { ScrobbleItem } from '../../domain/scrobble.models';
import type { TrackListPlanStats } from '../../domain/track-list-planner';
import { ScrobblePreviewComponent } from '../scrobble-preview/scrobble-preview.component';

/** Preview step of a track-list run (playlist, album): totals plus every planned scrobble. */
@Component({
  selector: 'vs-run-preview',
  imports: [DatePipe, DecimalPipe, DurationPipe, MatButtonModule, ScrobblePreviewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (stats(); as s) {
      <dl class="stats" aria-label="Resumo da prévia">
        <div>
          <dt>Total de scrobbles</dt>
          <dd class="primary">{{ items().length | number }}</dd>
        </div>
        <div>
          <dt>Músicas × repetições</dt>
          <dd>{{ s.tracks }} × {{ s.repetitions }}</dd>
        </div>
        <div>
          <dt>Período</dt>
          <dd class="small">{{ s.start * 1000 | date: 'dd/MM HH:mm' }} → {{ s.end * 1000 | date: 'dd/MM HH:mm' }}</dd>
        </div>
        <div>
          <dt>Tempo de audição</dt>
          <dd class="small">{{ s.spanSeconds | duration }}</dd>
        </div>
      </dl>
    }
    <vs-scrobble-preview [items]="items()" [locked]="locked()" (remove)="remove.emit($event)" />
    <div class="actions">
      <button mat-button type="button" (click)="back.emit()">Voltar</button>
      <button mat-flat-button type="button" (click)="next.emit()" [disabled]="items().length === 0">Continuar para envio</button>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 12px;
      margin: 0 0 16px;
    }
    .stats div {
      padding: 14px;
      border-radius: 16px;
      background: var(--mat-sys-surface-container-high);
    }
    dt {
      font: var(--mat-sys-label-large);
      color: var(--mat-sys-on-surface-variant);
    }
    dd {
      margin: 4px 0 0;
      font: var(--mat-sys-headline-small);
    }
    .primary {
      color: var(--mat-sys-primary);
    }
    .small {
      font: var(--mat-sys-title-medium);
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 16px;
    }
  `,
})
export class RunPreviewComponent {
  readonly stats = input<TrackListPlanStats | null>(null);
  readonly items = input.required<readonly ScrobbleItem[]>();
  readonly locked = input(false);

  readonly remove = output<string>();
  readonly back = output<void>();
  readonly next = output<void>();
}
