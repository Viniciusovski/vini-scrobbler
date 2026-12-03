import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatPaginatorModule, type PageEvent } from '@angular/material/paginator';
import { MatTooltipModule } from '@angular/material/tooltip';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import type { RecentScrobble } from '../../domain/scrobble.models';

/** "Histórico de scrobbles" list. Presentational: emits intents only. */
@Component({
  selector: 'vs-recent-scrobbles',
  imports: [DatePipe, DecimalPipe, MatButtonModule, MatIconModule, MatMenuModule, MatPaginatorModule, MatTooltipModule, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './recent-scrobbles.component.html',
  styleUrl: './recent-scrobbles.component.scss',
})
export class RecentScrobblesComponent {
  readonly items = input.required<readonly RecentScrobble[]>();
  readonly total = input(0);
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  /** `lastfm`: the account history; `local`: the plays sent by this app. */
  readonly source = input<'lastfm' | 'local'>('lastfm');
  readonly pageIndex = input(0);
  readonly pageSize = input(50);
  /** Shows the "Limpar" button (only the app's own records can be cleared). */
  readonly canClear = input(false);

  readonly copy = output<RecentScrobble>();
  readonly page = output<number>();
  readonly refresh = output<void>();
  readonly clear = output<void>();

  protected readonly skeletons = Array.from({ length: 6 }, (_, i) => i);

  protected onPage(event: PageEvent): void {
    this.page.emit(event.pageIndex);
  }

  protected readonly trackKey = (item: RecentScrobble, index: number): string => `${item.timestamp ?? 'now'}-${item.artist}-${item.track}-${index}`;
}
