/** The authenticated Last.fm user, as exposed by the BFF. Contains no credentials. */
export interface AuthUser {
  readonly name: string;
  readonly realName: string | null;
  readonly profileUrl: string | null;
  readonly avatarUrl: string | null;
  readonly playCount: number | null;
}

export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous';

/** Reasons the BFF can send back on `/login?authError=` after the OAuth callback. */
export type AuthErrorReason = 'denied' | 'state' | 'token' | 'upstream';

export const AUTH_ERROR_MESSAGES: Readonly<Record<AuthErrorReason, string>> = {
  denied: 'O acesso não foi autorizado no Last.fm.',
  state: 'A tentativa de login expirou ou é inválida. Tente novamente.',
  token: 'O token do Last.fm é inválido ou expirou. Tente novamente.',
  upstream: 'O Last.fm não respondeu. Tente novamente em instantes.',
};
