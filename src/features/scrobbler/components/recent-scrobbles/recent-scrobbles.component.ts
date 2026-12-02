import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import type { RecentScrobble } from '../../domain/scrobble.models';

/** "Histórico de scrobbles" list. Presentational: emits intents only. */
@Component({
  selector: 'vs-recent-scrobbles',
  imports: [DatePipe, DecimalPipe, MatButtonModule, MatIconModule, MatMenuModule, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './recent-scrobbles.component.html',
  styleUrl: './recent-scrobbles.component.scss',
})
export class RecentScrobblesComponent {
  readonly items = input.required<readonly RecentScrobble[]>();
  readonly total = input(0);
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  /** Explains why the list is not the Last.fm account history (Pro required). */
  readonly notice = input<string | null>(null);
  readonly hasMore = input(false);

  readonly copy = output<RecentScrobble>();
  readonly loadMore = output<void>();
  readonly refresh = output<void>();

  protected readonly skeletons = Array.from({ length: 6 }, (_, i) => i);

  protected readonly trackKey = (item: RecentScrobble, index: number): string => `${item.timestamp ?? 'now'}-${item.artist}-${item.track}-${index}`;
}
