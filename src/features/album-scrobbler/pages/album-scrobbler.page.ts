import { BreakpointObserver } from '@angular/cdk/layout';
import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, afterRenderEffect, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatStepper, MatStepperModule } from '@angular/material/stepper';
import { NotificationService } from '@core/notifications/notification.service';
import { RepeatOptionsComponent } from '@features/scrobbler/components/repeat-options/repeat-options.component';
import { RunPreviewComponent } from '@features/scrobbler/components/run-preview/run-preview.component';
import { RunSendComponent } from '@features/scrobbler/components/run-send/run-send.component';
import { TrackPickerComponent } from '@features/scrobbler/components/track-picker/track-picker.component';
import type { TrackListOptions } from '@features/scrobbler/domain/track-list.models';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import { Subject, debounceTime, distinctUntilChanged, firstValueFrom, map } from 'rxjs';
import { AlbumScrobblerFacade } from '../application/album-scrobbler.facade';
import { AlbumGridComponent } from '../components/album-grid/album-grid.component';
import { ArtistGridComponent } from '../components/artist-grid/artist-grid.component';
import { recordTypeLabel, releaseYear, type AlbumSearchMode } from '../domain/album.models';

/** Stepper indexes, in the order of the business flow. */
export const AlbumStep = { Search: 0, Tracks: 1, Options: 2, Preview: 3, Send: 4 } as const;

/** Container (smart) component of the "Album Scrobbler" flow. */
@Component({
  selector: 'vs-album-scrobbler-page',
  imports: [
    DecimalPipe,
    DurationPipe,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatStepperModule,
    SkeletonComponent,
    ArtistGridComponent,
    AlbumGridComponent,
    TrackPickerComponent,
    RepeatOptionsComponent,
    RunPreviewComponent,
    RunSendComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './album-scrobbler.page.html',
  styleUrl: './album-scrobbler.page.scss',
})
export class AlbumScrobblerPage {
  protected readonly facade = inject(AlbumScrobblerFacade);
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);

  protected readonly Step = AlbumStep;
  protected readonly step = signal<number>(AlbumStep.Search);
  protected readonly vertical = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 719px)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  /** An album was picked (loading, loaded or failed): the tracks step shows its state. */
  protected readonly albumChosen = computed(() => !!this.facade.album() || this.facade.albumLoading() || !!this.facade.albumError());
  protected readonly typeLabel = recordTypeLabel;
  protected readonly year = releaseYear;

  private readonly stepper = viewChild.required(MatStepper);
  private readonly typed$ = new Subject<string>();

  constructor() {
    this.facade.resetAnchor();
    // Search while typing (debounced); Enter searches immediately.
    this.typed$.pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(inject(DestroyRef))).subscribe((query) => this.facade.search(query));

    // The stepper is linear and its steps' [completed] inputs are applied after its own inputs,
    // so the index is pushed after rendering (see SpotifyPlaylistPage).
    afterRenderEffect(() => {
      const stepper = this.stepper();
      const target = this.step();
      if (stepper.selectedIndex !== target) stepper.selectedIndex = target;
      if (stepper.selectedIndex !== target) this.step.set(stepper.selectedIndex);
    });
  }

  protected onType(event: Event): void {
    this.typed$.next((event.target as HTMLInputElement).value);
  }

  protected searchNow(event: Event, value: string): void {
    event.preventDefault();
    this.facade.search(value);
  }

  protected setMode(mode: AlbumSearchMode): void {
    this.facade.setMode(mode);
  }

  protected openAlbum(albumId: string): void {
    if (this.facade.openAlbum(albumId)) this.step.set(AlbumStep.Tracks);
  }

  protected onOptionsChanged(changes: Partial<TrackListOptions>): void {
    this.facade.setOptions(changes);
  }

  protected generatePreview(): void {
    if (this.facade.generatePreview()) this.step.set(AlbumStep.Preview);
    else this.notifications.error('Não foi possível gerar a prévia. Revise as opções.');
  }

  protected async submit(): Promise<void> {
    const total = this.facade.counts().sendable;
    const confirmed = await firstValueFrom(
      this.confirm.confirm({ title: 'Enviar para o Last.fm', message: `Enviar ${total} scrobble(s) para a sua conta do Last.fm?`, confirmLabel: 'Enviar' }),
    );
    if (!confirmed) return;

    const summary = await this.facade.submit();
    if (this.facade.issues().some((issue) => issue.severity === 'error')) {
      this.notifications.error('A prévia ficou desatualizada. Gere a prévia novamente.');
      this.step.set(AlbumStep.Options);
      return;
    }
    if (summary.cancelled) this.notifications.info(`Envio cancelado. ${summary.accepted} scrobble(s) aceitos antes do cancelamento.`);
    else if (summary.failed === 0 && summary.ignored === 0 && summary.notSent === 0)
      this.notifications.success(`${summary.accepted} scrobble(s) enviados ao Last.fm!`);
    else this.notifications.error(`Envio finalizado: ${summary.accepted} aceitos, ${summary.ignored} ignorados, ${summary.failed} com falha.`);
  }

  protected newRun(): void {
    this.facade.clearPreview();
    this.step.set(AlbumStep.Options);
  }
}
