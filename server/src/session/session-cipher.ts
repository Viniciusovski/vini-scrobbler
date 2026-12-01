import { SealedBox } from './sealed-box.js';

export interface SessionPayload {
  /** Last.fm username. */
  readonly name: string;
  /** Last.fm session key (never expires unless the user revokes access). */
  readonly sk: string;
  /** Issued-at, UNIX seconds. */
  readonly iat: number;
}

/**
 * Seals the Last.fm session into an opaque, tamper-proof cookie value (AES-256-GCM).
 * The session key therefore never reaches JavaScript and cannot be forged,
 * while the server stays stateless (no session store to operate).
 */
export class SessionCipher {
  private readonly box: SealedBox;

  constructor(
    secret: string,
    private readonly maxAgeSeconds: number,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {
    this.box = new SealedBox(secret, 'session-cookie-v1');
  }

  seal(payload: Omit<SessionPayload, 'iat'>): string {
    const body: SessionPayload = { ...payload, iat: this.now() };
    return this.box.seal(body);
  }

  /** Returns `null` for anything invalid, tampered or expired. */
  open(value: string | undefined): SessionPayload | null {
    const payload = this.box.open(value) as Partial<SessionPayload> | null;
    if (!payload || typeof payload.name !== 'string' || typeof payload.sk !== 'string' || typeof payload.iat !== 'number') return null;
    if (this.now() - payload.iat > this.maxAgeSeconds) return null;
    return { name: payload.name, sk: payload.sk, iat: payload.iat };
  }
}
