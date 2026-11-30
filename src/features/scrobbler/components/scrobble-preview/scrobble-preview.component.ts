import { ScrollingModule } from '@angular/cdk/scrolling';
import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import { EmptyStateComponent } from '@shared/ui/empty-state/empty-state.component';
import { StatusBadgeComponent } from '@shared/ui/status-badge/status-badge.component';
import type { ScrobbleItem } from '../../domain/scrobble.models';

/** Row height in px — must match `.row` in the stylesheet (virtual scroll requirement). */
export const PREVIEW_ROW_HEIGHT = 68;
const MAX_VIEWPORT_HEIGHT = PREVIEW_ROW_HEIGHT * 8;

/**
 * Presentational list of queued scrobbles. Virtualised with the CDK so thousands of
 * rows stay smooth (RNF06). Emits intents only; it owns no state.
 */
@Component({
  selector: 'vs-scrobble-preview',
  imports: [ScrollingModule, DatePipe, DurationPipe, MatButtonModule, MatIconModule, MatTooltipModule, EmptyStateComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './scrobble-preview.component.html',
  styleUrl: './scrobble-preview.component.scss',
})
export class ScrobblePreviewComponent {
  readonly items = input.required<readonly ScrobbleItem[]>();
  /** Disables removal while a submission runs. */
  readonly locked = input(false);
  readonly remove = output<string>();

  protected readonly rowHeight = PREVIEW_ROW_HEIGHT;
  protected readonly viewportHeight = computed(() => Math.min(this.items().length * PREVIEW_ROW_HEIGHT, MAX_VIEWPORT_HEIGHT));

  protected readonly trackById = (_index: number, item: ScrobbleItem): string => item.id;

  protected canRemove(item: ScrobbleItem): boolean {
    return !this.locked() && item.status !== 'sending';
  }
}
