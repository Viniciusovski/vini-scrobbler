import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { AuthFacade } from '../../application/auth.facade';
import { AUTH_ERROR_MESSAGES, type AuthErrorReason } from '../../domain/auth.models';

function isAuthErrorReason(value: string | undefined): value is AuthErrorReason {
  return value !== undefined && value in AUTH_ERROR_MESSAGES;
}

@Component({
  selector: 'vs-login-page',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './login.page.html',
  styleUrl: './login.page.scss',
})
export class LoginPage {
  private readonly auth = inject(AuthFacade);

  /** Bound from the query string via withComponentInputBinding(). */
  readonly authError = input<string>();
  readonly returnUrl = input<string>();

  protected readonly redirecting = signal(false);
  protected readonly errorMessage = computed(() => {
    const reason = this.authError();
    if (isAuthErrorReason(reason)) return AUTH_ERROR_MESSAGES[reason];
    return reason ? 'Não foi possível concluir o login.' : this.auth.error();
  });

  protected readonly features = [
    { icon: 'library_add', title: 'Em massa', text: 'Defina exatamente quantos scrobbles criar de uma só vez.' },
    { icon: 'schedule', title: 'Horários realistas', text: 'Timestamps distribuídos pela duração real da faixa.' },
    { icon: 'fact_check', title: 'Revise antes', text: 'Prévia editável, progresso e resultado por item.' },
  ] as const;

  protected connect(): void {
    this.redirecting.set(true);
    this.auth.login(this.returnUrl() ?? '/scrobble');
  }
}
