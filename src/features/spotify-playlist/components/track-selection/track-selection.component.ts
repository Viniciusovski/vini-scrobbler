import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatPaginatorModule } from '@angular/material/paginator';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import type { PlaylistDetails } from '../../domain/spotify.models';

/** Step 3: playlist header and the track list with checkboxes. Presentational only. */
@Component({
  selector: 'vs-track-selection',
  imports: [
    DecimalPipe,
    DurationPipe,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatPaginatorModule,
    MatTooltipModule,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './track-selection.component.html',
  styleUrl: './track-selection.component.scss',
})
export class TrackSelectionComponent {
  readonly playlist = input<PlaylistDetails | null>(null);
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  readonly errorCode = input<string | null>(null);
  /** RN04 message when the playlist exceeds the item limit. */
  readonly limitWarning = input<string | null>(null);
  readonly selected = input.required<ReadonlySet<number>>();
  /** Rows per page (large playlists are paginated instead of rendered at once). */
  readonly pageSize = input(50);

  readonly toggle = output<number>();
  readonly selectAll = output<void>();
  readonly clearSelection = output<void>();
  readonly reload = output<void>();
  readonly continue = output<void>();

  protected readonly filter = signal('');
  protected readonly skeletons = Array.from({ length: 8 }, (_, i) => i);

  protected readonly visibleTracks = computed(() => {
    const tracks = this.playlist()?.tracks ?? [];
    const term = this.filter().trim().toLocaleLowerCase('pt-BR');
    if (!term) return tracks;
    return tracks.filter((t) => t.name.toLocaleLowerCase('pt-BR').includes(term) || t.artists.some((a) => a.toLocaleLowerCase('pt-BR').includes(term)));
  });

  protected readonly selectedDurationSeconds = computed(() => {
    const selected = this.selected();
    return (this.playlist()?.tracks ?? []).filter((t) => selected.has(t.position)).reduce((sum, t) => sum + Math.round(t.durationMs / 1000), 0);
  });

  protected readonly allSelected = computed(() => {
    const tracks = this.playlist()?.tracks ?? [];
    return tracks.length > 0 && tracks.every((t) => this.selected().has(t.position));
  });

  protected readonly pageIndex = signal(0);
  protected readonly pagedTracks = computed(() => {
    const start = this.pageIndex() * this.pageSize();
    return this.visibleTracks().slice(start, start + this.pageSize());
  });

  constructor() {
    // A new playlist starts on the first page.
    effect(() => {
      this.playlist();
      untracked(() => this.pageIndex.set(0));
    });
  }

  protected onFilter(event: Event): void {
    this.filter.set((event.target as HTMLInputElement).value);
    this.pageIndex.set(0);
  }

  protected toggleAll(): void {
    if (this.allSelected()) this.clearSelection.emit();
    else this.selectAll.emit();
  }
}
