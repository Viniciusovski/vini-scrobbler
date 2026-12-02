import { ClipboardModule } from '@angular/cdk/clipboard';
import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import type { SpotifyConnectionStatus } from '../../application/spotify-auth.service';
import type { SpotifyProfile } from '../../domain/spotify.models';

/** Step 1: shows the Spotify connection and offers connect / disconnect. Presentational only. */
@Component({
  selector: 'vs-spotify-connect-card',
  imports: [ClipboardModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (status()) {
      @case ('connected') {
        <div class="row" aria-live="polite">
          @if (profile()?.imageUrl; as image) {
            <img class="avatar" [src]="image" alt="" width="48" height="48" />
          } @else {
            <span class="avatar fallback" aria-hidden="true"><mat-icon>person</mat-icon></span>
          }
          <div class="who">
            <span class="label">Conectado ao Spotify como</span>
            <strong>{{ profile()?.displayName }}</strong>
          </div>
          <span class="spacer"></span>
          <button mat-button type="button" (click)="disconnect.emit()" [disabled]="busy()"><mat-icon>link_off</mat-icon> Desconectar</button>
          <button mat-flat-button type="button" (click)="continue.emit()">Continuar</button>
        </div>
      }
      @case ('not-configured') {
        <div class="notice" role="note">
          <mat-icon aria-hidden="true">settings</mat-icon>
          <div>
            <strong>Integração com o Spotify desativada no servidor</strong>
            <p>
              Defina as variáveis de ambiente <code>SPOTIFY_CLIENT_ID</code> e <code>SPOTIFY_CLIENT_SECRET</code>, reinicie o servidor e acesse o app por
              <code>http://127.0.0.1:4200</code>. O passo a passo está no README.
            </p>
          </div>
        </div>
      }
      @case ('error') {
        <div class="notice error" role="alert">
          <mat-icon aria-hidden="true">cloud_off</mat-icon>
          <div>
            <strong>Não foi possível verificar a conexão com o Spotify</strong>
            <p>{{ error() }}</p>
          </div>
          <button mat-button type="button" (click)="retry.emit()">Tentar novamente</button>
        </div>
      }
      @case ('disconnected') {
        <div class="connect">
          <p>
            Conecte sua conta do Spotify para escolher uma playlist. O acesso é somente leitura (<em>playlist-read-private</em>,
            <em>playlist-read-collaborative</em>) e pode ser revogado a qualquer momento no Spotify.
          </p>
          @if (error(); as message) {
            <p class="inline-error" role="alert"><mat-icon aria-hidden="true">error</mat-icon>{{ message }}</p>
          }
          @if (redirectUri(); as uri) {
            <div class="redirect" role="note">
              <span>
                No <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">Spotify Developer Dashboard</a>, a
                <strong>Redirect URI</strong> do app precisa ser exatamente:
              </span>
              <code>{{ uri }}</code>
              <button mat-stroked-button type="button" [cdkCopyToClipboard]="uri" (cdkCopyToClipboardCopied)="copied.set($event)">
                <mat-icon>{{ copied() ? 'check' : 'content_copy' }}</mat-icon>
                {{ copied() ? 'Copiada' : 'Copiar' }}
              </button>
              <small
                >Se o Spotify mostrar "redirect_uri: Not matching configuration", cadastre este endereço em Settings → Redirect URIs e clique em Save.</small
              >
            </div>
          }
          <button mat-flat-button type="button" class="spotify" (click)="connect.emit()" [disabled]="busy()">
            @if (busy()) {
              <mat-spinner diameter="18" />
            } @else {
              <mat-icon>link</mat-icon>
            }
            Conectar Spotify
          </button>
        </div>
      }
      @default {
        <div class="row" aria-busy="true" aria-label="Verificando conexão com o Spotify">
          <vs-skeleton width="48px" height="48px" shape="circle" />
          <div class="who">
            <vs-skeleton width="160px" height="12px" />
            <vs-skeleton width="220px" height="18px" />
          </div>
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
    }
    .avatar {
      width: 48px;
      height: 48px;
      border-radius: 50%;
      object-fit: cover;
    }
    .fallback {
      display: grid;
      place-items: center;
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .who {
      display: grid;
      gap: 6px;
    }
    .label {
      font: var(--mat-sys-label-medium);
      color: var(--mat-sys-on-surface-variant);
    }
    .spacer {
      flex: 1;
    }
    .connect p {
      margin: 0 0 16px;
      color: var(--mat-sys-on-surface-variant);
      max-width: 70ch;
    }
    .spotify {
      height: 48px;
      padding: 0 24px;
    }
    .spotify mat-spinner {
      display: inline-block;
      margin-right: 8px;
    }
    .notice {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 16px;
      border-radius: 16px;
      background: var(--mat-sys-surface-container-high);
    }
    .notice p {
      margin: 4px 0 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .notice mat-icon {
      color: var(--vs-warning);
      flex: none;
    }
    .notice.error mat-icon {
      color: var(--mat-sys-error);
    }
    .inline-error {
      display: flex;
      gap: 8px;
      align-items: center;
      color: var(--mat-sys-error) !important;
    }
    .redirect {
      display: grid;
      gap: 8px;
      justify-items: start;
      margin: 0 0 16px;
      padding: 12px 14px;
      border-radius: 12px;
      background: var(--mat-sys-surface-container-high);
      font: var(--mat-sys-body-medium);
    }
    .redirect code {
      padding: 4px 8px;
      border-radius: 6px;
      background: var(--mat-sys-surface-container-highest);
      word-break: break-all;
    }
    .redirect small {
      color: var(--mat-sys-on-surface-variant);
    }
    code {
      font-size: 0.9em;
    }
  `,
})
export class SpotifyConnectCardComponent {
  readonly status = input.required<SpotifyConnectionStatus>();
  readonly profile = input<SpotifyProfile | null>(null);
  readonly error = input<string | null>(null);
  /** True while a redirect or disconnect is in progress. */
  readonly busy = input(false);
  /** Redirect URI the server sends to Spotify (must match the Dashboard). */
  readonly redirectUri = input<string | null>(null);

  protected readonly copied = signal(false);

  readonly connect = output<void>();
  readonly disconnect = output<void>();
  readonly retry = output<void>();
  readonly continue = output<void>();
}
