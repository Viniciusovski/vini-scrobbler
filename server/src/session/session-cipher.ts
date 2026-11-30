import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

export interface SessionPayload {
  /** Last.fm username. */
  readonly name: string;
  /** Last.fm session key (never expires unless the user revokes access). */
  readonly sk: string;
  /** Issued-at, UNIX seconds. */
  readonly iat: number;
}

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const VERSION = 'v1';

/**
 * Seals the session into an opaque, tamper-proof cookie value (AES-256-GCM).
 * The session key therefore never reaches JavaScript and cannot be forged,
 * while the server stays stateless (no session store to operate).
 */
export class SessionCipher {
  private readonly key: Buffer;

  constructor(
    secret: string,
    private readonly maxAgeSeconds: number,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {
    if (secret.length < 16) throw new Error('Session secret must have at least 16 characters');
    this.key = Buffer.from(hkdfSync('sha256', secret, 'vini-scrobbler', 'session-cookie-v1', 32));
  }

  seal(payload: Omit<SessionPayload, 'iat'>): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const body: SessionPayload = { ...payload, iat: this.now() };
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
    return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')}`;
  }

  /** Returns `null` for anything invalid, tampered or expired. */
  open(value: string | undefined): SessionPayload | null {
    if (!value?.startsWith(`${VERSION}.`)) return null;
    try {
      const raw = Buffer.from(value.slice(VERSION.length + 1), 'base64url');
      if (raw.length <= IV_BYTES + TAG_BYTES) return null;
      const decipher = createDecipheriv(ALGORITHM, this.key, raw.subarray(0, IV_BYTES));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const json = Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
      const payload = JSON.parse(json) as Partial<SessionPayload>;
      if (typeof payload.name !== 'string' || typeof payload.sk !== 'string' || typeof payload.iat !== 'number') return null;
      if (this.now() - payload.iat > this.maxAgeSeconds) return null;
      return { name: payload.name, sk: payload.sk, iat: payload.iat };
    } catch {
      return null;
    }
  }
}
