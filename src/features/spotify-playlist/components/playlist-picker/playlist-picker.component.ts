import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import { parsePlaylistReference } from '../../domain/playlist-reference';
import type { PlaylistSummary } from '../../domain/spotify.models';

/** Step 2: paste a playlist link or pick one of the user's playlists. Presentational only. */
@Component({
  selector: 'vs-playlist-picker',
  imports: [DecimalPipe, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './playlist-picker.component.html',
  styleUrl: './playlist-picker.component.scss',
})
export class PlaylistPickerComponent {
  readonly playlists = input.required<readonly PlaylistSummary[]>();
  readonly total = input(0);
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  readonly hasMore = input(false);
  /** Id of the playlist being opened / currently open. */
  readonly activeId = input<string | null>(null);

  readonly open = output<string>();
  readonly loadMore = output<void>();
  readonly retry = output<void>();

  protected readonly reference = signal('');
  protected readonly filter = signal('');
  protected readonly referenceInvalid = computed(() => this.reference().trim() !== '' && parsePlaylistReference(this.reference()) === null);
  protected readonly skeletons = Array.from({ length: 6 }, (_, i) => i);

  protected readonly visible = computed(() => {
    const term = this.filter().trim().toLocaleLowerCase('pt-BR');
    return term
      ? this.playlists().filter((p) => p.name.toLocaleLowerCase('pt-BR').includes(term) || p.owner.displayName.toLocaleLowerCase('pt-BR').includes(term))
      : this.playlists();
  });

  protected submitReference(event: Event): void {
    event.preventDefault();
    if (this.reference().trim() && !this.referenceInvalid()) this.open.emit(this.reference().trim());
  }

  protected onInput(target: 'reference' | 'filter', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    (target === 'reference' ? this.reference : this.filter).set(value);
  }
}
