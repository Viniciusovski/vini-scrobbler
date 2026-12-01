import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Placeholder shimmer shown while content loads (skeleton loading).
 * Purely decorative: the loading state itself must be announced by the container (aria-busy).
 */
@Component({
  selector: 'vs-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    '[style.width]': 'width()',
    '[style.height]': 'height()',
    '[style.border-radius]': 'radius()',
  },
  template: '',
  styles: `
    :host {
      display: block;
      background: linear-gradient(
        90deg,
        var(--mat-sys-surface-container-high) 25%,
        var(--mat-sys-surface-container-highest) 50%,
        var(--mat-sys-surface-container-high) 75%
      );
      background-size: 200% 100%;
      animation: vs-shimmer 1.4s ease-in-out infinite;
    }
    @keyframes vs-shimmer {
      from {
        background-position: 200% 0;
      }
      to {
        background-position: -200% 0;
      }
    }
  `,
})
export class SkeletonComponent {
  readonly width = input('100%');
  readonly height = input('16px');
  /** `circle` for avatars, otherwise any CSS radius. */
  readonly shape = input<'rect' | 'circle'>('rect');
  protected readonly radius = computed(() => (this.shape() === 'circle' ? '50%' : '8px'));
}
