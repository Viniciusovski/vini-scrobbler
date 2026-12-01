import { BreakpointObserver } from '@angular/cdk/layout';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, input, signal, viewChild, type OnInit } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatStepper, MatStepperModule } from '@angular/material/stepper';
import { Router, RouterLink } from '@angular/router';
import { NotificationService } from '@core/notifications/notification.service';
import { ScrobblePreviewComponent } from '@features/scrobbler/components/scrobble-preview/scrobble-preview.component';
import { SubmissionProgressComponent } from '@features/scrobbler/components/submission-progress/submission-progress.component';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { firstValueFrom, map } from 'rxjs';
import { SpotifyPlaylistFacade } from '../application/spotify-playlist.facade';
import { PlaylistOptionsComponent } from '../components/playlist-options/playlist-options.component';
import { PlaylistPickerComponent } from '../components/playlist-picker/playlist-picker.component';
import { SpotifyConnectCardComponent } from '../components/spotify-connect-card/spotify-connect-card.component';
import { TrackSelectionComponent } from '../components/track-selection/track-selection.component';
import { SPOTIFY_CALLBACK_MESSAGES, isSpotifyCallbackError, type PlaylistScrobbleOptions } from '../domain/spotify.models';

/** Stepper indexes, in the order of the business flow. */
export const Step = { Connect: 0, Playlist: 1, Tracks: 2, Options: 3, Preview: 4, Send: 5 } as const;

/** Container (smart) component of the "Spotify Playlist Scrobbler" flow. */
@Component({
  selector: 'vs-spotify-playlist-page',
  imports: [
    DatePipe,
    DecimalPipe,
    DurationPipe,
    RouterLink,
    MatButtonModule,
    MatIconModule,
    MatStepperModule,
    SpotifyConnectCardComponent,
    PlaylistPickerComponent,
    TrackSelectionComponent,
    PlaylistOptionsComponent,
    ScrobblePreviewComponent,
    SubmissionProgressComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './spotify-playlist.page.html',
  styleUrl: './spotify-playlist.page.scss',
})
export class SpotifyPlaylistPage implements OnInit {
  protected readonly facade = inject(SpotifyPlaylistFacade);
  protected readonly spotify = this.facade.spotify;
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);

  /** Query parameters set by the BFF after the OAuth callback (withComponentInputBinding). */
  readonly spotifyStatus = input<string>();
  readonly spotifyError = input<string>();

  protected readonly Step = Step;
  protected readonly step = signal<number>(Step.Connect);
  protected readonly connecting = signal(false);
  protected readonly callbackError = signal<string | null>(null);
  protected readonly vertical = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 719px)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );

  private readonly stepper = viewChild.required(MatStepper);

  protected readonly activePlaylistId = computed(() => this.facade.playlist()?.id ?? null);

  constructor() {
    // The stepper is linear: it only accepts a new index once the previous steps are marked
    // completed. Those [completed] inputs are applied after the stepper's own inputs, so the
    // index is pushed after rendering; if the stepper still refuses, the signal follows it.
    afterRenderEffect(() => {
      const stepper = this.stepper();
      const target = this.step();
      if (stepper.selectedIndex !== target) stepper.selectedIndex = target;
      if (stepper.selectedIndex !== target) this.step.set(stepper.selectedIndex);
    });
  }
  protected readonly connectError = computed(() => this.callbackError() ?? this.spotify.error());

  async ngOnInit(): Promise<void> {
    this.handleCallbackParams();
    const status = await this.spotify.refresh();
    if (status === 'connected') {
      if (this.facade.library().value.items.length === 0) this.facade.loadPlaylists();
      this.step.set(this.facade.playlist() ? Step.Tracks : Step.Playlist);
    } else {
      this.step.set(Step.Connect);
    }
  }

  protected connect(): void {
    this.connecting.set(true);
    this.spotify.connect('/spotify');
  }

  protected async disconnect(): Promise<void> {
    const confirmed = await firstValueFrom(
      this.confirm.confirm({
        title: 'Desconectar Spotify',
        message: 'Remover a conexão com o Spotify deste navegador? Você pode conectar novamente a qualquer momento.',
        confirmLabel: 'Desconectar',
      }),
    );
    if (!confirmed) return;
    await this.spotify.disconnect();
    this.facade.closePlaylist();
    this.step.set(Step.Connect);
    this.notifications.info('Spotify desconectado.');
  }

  protected retryConnection(): void {
    void this.ngOnInit();
  }

  protected openPlaylist(reference: string): void {
    if (this.facade.openPlaylist(reference)) this.step.set(Step.Tracks);
  }

  protected onOptionsChanged(changes: Partial<PlaylistScrobbleOptions>): void {
    this.facade.setOptions(changes);
  }

  protected generatePreview(): void {
    if (this.facade.generatePreview()) this.step.set(Step.Preview);
    else this.notifications.error('Não foi possível gerar a prévia. Revise as opções.');
  }

  protected async submit(): Promise<void> {
    const total = this.facade.counts().sendable;
    const confirmed = await firstValueFrom(
      this.confirm.confirm({
        title: 'Enviar para o Last.fm',
        message: `Enviar ${total} scrobble(s) para a sua conta do Last.fm? Scrobbles enviados só podem ser removidos manualmente no site do Last.fm.`,
        confirmLabel: 'Enviar',
      }),
    );
    if (!confirmed) return;

    const summary = await this.facade.submit();
    if (this.facade.issues().some((issue) => issue.severity === 'error')) {
      this.notifications.error('A prévia ficou desatualizada. Gere a prévia novamente.');
      this.step.set(Step.Options);
      return;
    }
    if (summary.cancelled) this.notifications.info(`Envio cancelado. ${summary.accepted} scrobble(s) aceitos antes do cancelamento.`);
    else if (summary.failed === 0 && summary.ignored === 0 && summary.notSent === 0)
      this.notifications.success(`${summary.accepted} scrobble(s) enviados ao Last.fm!`);
    else this.notifications.error(`Envio finalizado: ${summary.accepted} aceitos, ${summary.ignored} ignorados, ${summary.failed} com falha.`);
  }

  protected newRun(): void {
    this.facade.clearPreview();
    this.step.set(Step.Options);
  }

  private handleCallbackParams(): void {
    const error = this.spotifyError();
    if (this.spotifyStatus() === 'connected') this.notifications.success('Spotify conectado com sucesso!');
    if (error) {
      const message = isSpotifyCallbackError(error) ? SPOTIFY_CALLBACK_MESSAGES[error] : 'Não foi possível conectar ao Spotify.';
      this.callbackError.set(message);
      this.notifications.error(message);
    }
    if (error || this.spotifyStatus()) void this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }
}
