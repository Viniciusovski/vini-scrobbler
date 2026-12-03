import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TrackPickerComponent } from '@features/scrobbler/components/track-picker/track-picker.component';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import type { PlaylistDetails } from '../../domain/spotify.models';

/** Step 3: playlist header plus the shared track picker. Presentational only. */
@Component({
  selector: 'vs-track-selection',
  imports: [DecimalPipe, MatButtonModule, MatIconModule, MatTooltipModule, SkeletonComponent, TrackPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './track-selection.component.html',
  styleUrl: './track-selection.component.scss',
})
export class TrackSelectionComponent {
  readonly playlist = input<PlaylistDetails | null>(null);
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  readonly errorCode = input<string | null>(null);
  /** Shown only when the server stopped reading at its safety ceiling. */
  readonly limitWarning = input<string | null>(null);
  readonly selected = input.required<ReadonlySet<number>>();
  readonly pageSize = input(50);

  readonly toggle = output<number>();
  readonly selectAll = output<void>();
  readonly clearSelection = output<void>();
  readonly reload = output<void>();
  readonly continue = output<void>();

  protected readonly skeletons = Array.from({ length: 6 }, (_, i) => i);
}
