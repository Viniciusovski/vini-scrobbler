import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import type { PlanIssue } from '../../domain/scrobble.models';
import type { SubmissionPhase, SubmissionProgress } from '../../domain/submission.models';
import { SubmissionProgressComponent } from '../submission-progress/submission-progress.component';

export interface RunCounts {
  readonly sendable: number;
  readonly pending: number;
  readonly failed: number;
}

/** Send step of a track-list run: blocking issues, progress, cancel and resend. */
@Component({
  selector: 'vs-run-send',
  imports: [DecimalPipe, MatButtonModule, MatIconModule, RouterLink, SubmissionProgressComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (issues().length) {
      <ul class="issues">
        @for (issue of issues(); track issue.code) {
          <li role="alert"><mat-icon aria-hidden="true">error</mat-icon>{{ issue.message }}</li>
        }
      </ul>
    }

    @if (phase() !== 'idle') {
      <vs-submission-progress [progress]="progress()" [phase]="phase()" [haltReason]="haltReason()" (cancel)="cancel.emit()" />
    }

    <div class="actions">
      @if (phase() === 'finished') {
        <a mat-button routerLink="/scrobble" [queryParams]="{ tab: 'historico' }"><mat-icon>history</mat-icon> Ver histórico de scrobbles</a>
        <button mat-stroked-button type="button" (click)="newRun.emit()">Novo envio</button>
      }
      @if (canSubmit()) {
        <button mat-flat-button type="button" class="submit" (click)="submit.emit()">
          <mat-icon>send</mat-icon>
          @if (counts().failed > 0 && counts().pending === 0) {
            Reenviar {{ counts().failed | number }} com falha
          } @else {
            Enviar {{ counts().sendable | number }} scrobble(s)
          }
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .issues {
      list-style: none;
      margin: 0 0 12px;
      padding: 12px 16px;
      border-radius: 12px;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .issues li {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 16px;
    }
    .submit {
      height: 52px;
      padding: 0 28px;
      font: var(--mat-sys-title-small);
    }
    @media (max-width: 599px) {
      .actions > * {
        flex: 1;
      }
    }
  `,
})
export class RunSendComponent {
  readonly issues = input<readonly PlanIssue[]>([]);
  readonly phase = input.required<SubmissionPhase>();
  readonly progress = input.required<SubmissionProgress>();
  readonly haltReason = input<string | null>(null);
  readonly counts = input.required<RunCounts>();
  readonly canSubmit = input(false);

  readonly submit = output<void>();
  readonly cancel = output<void>();
  readonly newRun = output<void>();
}
