import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatPaginatorModule, type PageEvent } from '@angular/material/paginator';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import { recordTypeLabel, releaseYear, type AlbumSummary } from '../../domain/album.models';

/** Album covers (discography page or album search results). Presentational. */
@Component({
  selector: 'vs-album-grid',
  imports: [MatIconModule, MatPaginatorModule, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="grid" aria-label="Álbuns" [attr.aria-busy]="loading()">
      @if (loading()) {
        @for (i of skeletons; track i) {
          <li class="card" aria-hidden="true">
            <vs-skeleton height="160px" />
            <vs-skeleton width="80%" height="14px" />
            <vs-skeleton width="50%" height="12px" />
          </li>
        }
      } @else {
        @for (album of albums(); track album.id) {
          <li>
            <button
              type="button"
              class="card"
              [class.active]="album.id === activeId()"
              (click)="open.emit(album.id)"
              [attr.aria-pressed]="album.id === activeId()"
            >
              @if (album.imageUrl) {
                <img [src]="album.imageUrl" alt="" loading="lazy" />
              } @else {
                <span class="cover" aria-hidden="true"><mat-icon>album</mat-icon></span>
              }
              <span class="title">{{ album.title }}</span>
              <span class="sub">
                @if (showArtist()) {
                  {{ album.artist }} ·
                }
                {{ typeLabel(album.recordType) }}
                @if (year(album.releaseDate); as y) {
                  · {{ y }}
                }
              </span>
            </button>
          </li>
        }
      }
    </ul>

    @if (total() > pageSize()) {
      <mat-paginator
        [length]="total()"
        [pageSize]="pageSize()"
        [pageIndex]="pageIndex()"
        [hidePageSize]="true"
        [showFirstLastButtons]="true"
        [disabled]="loading()"
        (page)="onPage($event)"
        aria-label="Páginas de álbuns"
      />
    }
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
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 12px;
    }
    .card {
      width: 100%;
      height: 100%;
      display: grid;
      align-content: start;
      gap: 6px;
      padding: 10px;
      border-radius: 14px;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition:
        background-color 150ms ease,
        border-color 150ms ease;
    }
    button.card:hover {
      background: var(--mat-sys-surface-container-high);
    }
    .card.active {
      border-color: var(--mat-sys-primary);
      background: color-mix(in srgb, var(--mat-sys-primary) 12%, transparent);
    }
    img,
    .cover {
      width: 100%;
      aspect-ratio: 1;
      border-radius: 10px;
      object-fit: cover;
    }
    .cover {
      display: grid;
      place-items: center;
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .title {
      font: var(--mat-sys-title-small);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .sub {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    mat-paginator {
      margin-top: 8px;
      background: transparent;
    }
    @media (max-width: 599px) {
      .grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
  `,
})
export class AlbumGridComponent {
  readonly albums = input.required<readonly AlbumSummary[]>();
  readonly loading = input(false);
  /** Shows the artist on each card (album search mixes artists; a discography does not). */
  readonly showArtist = input(true);
  readonly activeId = input<string | null>(null);
  readonly total = input(0);
  readonly pageSize = input(50);
  readonly pageIndex = input(0);

  readonly open = output<string>();
  readonly page = output<number>();

  protected readonly skeletons = Array.from({ length: 8 }, (_, i) => i);
  protected readonly typeLabel = recordTypeLabel;
  protected readonly year = releaseYear;

  protected onPage(event: PageEvent): void {
    this.page.emit(event.pageIndex);
  }
}
