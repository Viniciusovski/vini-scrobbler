import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

export type BadgeStatus = 'pending' | 'sending' | 'accepted' | 'ignored' | 'failed';

const META: Readonly<Record<BadgeStatus, { label: string; icon: string }>> = {
  pending: { label: 'Pendente', icon: 'schedule' },
  sending: { label: 'Enviando', icon: 'progress_activity' },
  accepted: { label: 'Enviado', icon: 'check_circle' },
  ignored: { label: 'Ignorado', icon: 'block' },
  failed: { label: 'Falhou', icon: 'error' },
};

@Component({
  selector: 'vs-status-badge',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'vs-status-badge', '[attr.data-status]': 'status()' },
  template: `
    <mat-icon aria-hidden="true" [class.vs-spin]="status() === 'sending'">{{ meta().icon }}</mat-icon>
    <span>{{ meta().label }}</span>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 10px 2px 6px;
      border-radius: 999px;
      font: var(--mat-sys-label-medium);
      white-space: nowrap;
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    mat-icon {
      font-size: 16px;
      width: 16px;
      height: 16px;
    }
    :host([data-status='accepted']) {
      background: color-mix(in srgb, var(--vs-success) 18%, transparent);
      color: var(--vs-success);
    }
    :host([data-status='ignored']) {
      background: color-mix(in srgb, var(--vs-warning) 18%, transparent);
      color: var(--vs-warning);
    }
    :host([data-status='failed']) {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    :host([data-status='sending']) {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
  `,
})
export class StatusBadgeComponent {
  readonly status = input.required<BadgeStatus>();
  protected readonly meta = computed(() => META[this.status()]);
}
