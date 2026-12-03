import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatPaginatorModule } from '@angular/material/paginator';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import type { PickableTrack } from '../../domain/track-list.models';

/**
 * Selectable, filterable, paginated list of tracks (playlist or album).
 * Presentational: the selection lives in the caller; only page and filter are local.
 */
@Component({
  selector: 'vs-track-picker',
  imports: [DecimalPipe, DurationPipe, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatPaginatorModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './track-picker.component.html',
  styleUrl: './track-picker.component.scss',
})
export class TrackPickerComponent {
  readonly tracks = input.required<readonly PickableTrack[]>();
  readonly selected = input.required<ReadonlySet<number>>();
  /** Rows per page (large lists are paginated instead of rendered at once). */
  readonly pageSize = input(50);

  readonly toggle = output<number>();
  readonly selectAll = output<void>();
  readonly clearSelection = output<void>();

  protected readonly filter = signal('');
  protected readonly pageIndex = signal(0);

  protected readonly visibleTracks = computed(() => {
    const term = this.filter().trim().toLocaleLowerCase('pt-BR');
    if (!term) return this.tracks();
    return this.tracks().filter((t) => t.name.toLocaleLowerCase('pt-BR').includes(term) || t.artists.some((a) => a.toLocaleLowerCase('pt-BR').includes(term)));
  });

  protected readonly pagedTracks = computed(() => {
    const start = this.pageIndex() * this.pageSize();
    return this.visibleTracks().slice(start, start + this.pageSize());
  });

  protected readonly selectedDurationSeconds = computed(() => {
    const selected = this.selected();
    return this.tracks()
      .filter((t) => selected.has(t.position))
      .reduce((sum, t) => sum + Math.round(t.durationMs / 1000), 0);
  });

  protected readonly allSelected = computed(() => this.tracks().length > 0 && this.tracks().every((t) => this.selected().has(t.position)));

  constructor() {
    // A new list starts on the first page, unfiltered.
    effect(() => {
      this.tracks();
      untracked(() => {
        this.pageIndex.set(0);
        this.filter.set('');
      });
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
