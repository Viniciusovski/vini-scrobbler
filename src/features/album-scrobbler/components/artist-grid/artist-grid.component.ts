import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import type { Artist } from '../../domain/album.models';

/** Artist search results. Presentational. */
@Component({
  selector: 'vs-artist-grid',
  imports: [DecimalPipe, MatIconModule, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="grid" aria-label="Artistas" [attr.aria-busy]="loading()">
      @if (loading()) {
        @for (i of skeletons; track i) {
          <li class="card" aria-hidden="true">
            <vs-skeleton width="64px" height="64px" shape="circle" />
            <span class="meta"><vs-skeleton width="70%" height="14px" /><vs-skeleton width="40%" height="12px" /></span>
          </li>
        }
      } @else {
        @for (artist of artists(); track artist.id) {
          <li>
            <button type="button" class="card" (click)="select.emit(artist)">
              @if (artist.imageUrl) {
                <img [src]="artist.imageUrl" alt="" width="64" height="64" loading="lazy" />
              } @else {
                <span class="avatar" aria-hidden="true"><mat-icon>person</mat-icon></span>
              }
              <span class="meta">
                <span class="name">{{ artist.name }}</span>
                @if (artist.albumCount !== null) {
                  <span class="sub">{{ artist.albumCount | number }} lançamento(s)</span>
                }
              </span>
            </button>
          </li>
        }
      }
    </ul>
  `,
  styles: `
    :host {
      display: block;
    }
    .grid {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
      gap: 10px;
    }
    .card {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px;
      border-radius: 14px;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition: background-color 150ms ease;
    }
    .card:hover {
      background: var(--mat-sys-surface-container-high);
    }
    img,
    .avatar {
      width: 64px;
      height: 64px;
      border-radius: 50%;
      object-fit: cover;
      flex: none;
    }
    .avatar {
      display: grid;
      place-items: center;
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .meta {
      display: grid;
      gap: 4px;
      min-width: 0;
      flex: 1;
    }
    .meta > span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .name {
      font: var(--mat-sys-title-small);
    }
    .sub {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ArtistGridComponent {
  readonly artists = input.required<readonly Artist[]>();
  readonly loading = input(false);
  readonly select = output<Artist>();

  protected readonly skeletons = Array.from({ length: 6 }, (_, i) => i);
}
