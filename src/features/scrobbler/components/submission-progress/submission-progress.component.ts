import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import type { SubmissionPhase, SubmissionProgress } from '../../application/scrobbler.facade';

@Component({
  selector: 'vs-submission-progress',
  imports: [DecimalPipe, MatButtonModule, MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">
      <p class="title" role="status" aria-live="polite">
        @if (phase() === 'submitting') {
          Enviando {{ progress().processed | number }} de {{ progress().total | number }}…
        } @else {
          Envio concluído: {{ progress().accepted | number }} de {{ progress().total | number }} aceitos
        }
      </p>
      @if (phase() === 'submitting') {
        <button mat-button type="button" (click)="cancel.emit()"><mat-icon>stop_circle</mat-icon> Cancelar</button>
      }
    </div>

    <mat-progress-bar
      [mode]="phase() === 'submitting' && progress().processed === 0 ? 'query' : 'determinate'"
      [value]="progress().percent"
      [attr.aria-label]="'Progresso do envio: ' + progress().percent + '%'"
    />

    <ul class="stats">
      <li class="ok"><mat-icon aria-hidden="true">check_circle</mat-icon>{{ progress().accepted | number }} aceitos</li>
      <li class="warn"><mat-icon aria-hidden="true">block</mat-icon>{{ progress().ignored | number }} ignorados</li>
      <li class="bad"><mat-icon aria-hidden="true">error</mat-icon>{{ progress().failed | number }} falhas</li>
      @if (remaining() > 0) {
        <li><mat-icon aria-hidden="true">schedule</mat-icon>{{ remaining() | number }} restantes</li>
      }
    </ul>

    @if (haltReason(); as reason) {
      <p class="halt" role="alert"><mat-icon aria-hidden="true">warning</mat-icon>{{ reason }}</p>
    }
  `,
  styles: `
    :host {
      display: block;
      padding: 16px;
      border-radius: 16px;
      background: var(--mat-sys-surface-container-high);
    }
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
      min-height: 40px;
    }
    .title {
      margin: 0;
      font: var(--mat-sys-title-small);
    }
    mat-progress-bar {
      border-radius: 999px;
      overflow: hidden;
    }
    .stats {
      list-style: none;
      display: flex;
      flex-wrap: wrap;
      gap: 8px 20px;
      margin: 12px 0 0;
      padding: 0;
      font: var(--mat-sys-label-large);
    }
    .stats li {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--mat-sys-on-surface-variant);
    }
    .stats mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
    }
    .ok {
      color: var(--vs-success) !important;
    }
    .warn {
      color: var(--vs-warning) !important;
    }
    .bad {
      color: var(--mat-sys-error) !important;
    }
    .halt {
      display: flex;
      gap: 8px;
      align-items: center;
      margin: 12px 0 0;
      color: var(--vs-warning);
      font: var(--mat-sys-body-medium);
    }
  `,
})
export class SubmissionProgressComponent {
  readonly progress = input.required<SubmissionProgress>();
  readonly phase = input.required<SubmissionPhase>();
  readonly haltReason = input<string | null>(null);
  readonly cancel = output<void>();

  protected readonly remaining = computed(() => this.progress().total - this.progress().processed);
}
