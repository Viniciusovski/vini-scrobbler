import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const VERSION = 'v1';

/**
 * Authenticated encryption (AES-256-GCM) of small JSON documents into opaque cookie values.
 *
 * Each purpose (Last.fm session, Spotify tokens...) derives its own key from the same secret
 * through HKDF with a distinct `info`, so a value sealed for one purpose can never be opened
 * as another (key separation). Tampered, truncated or foreign values simply fail to open.
 */
export class SealedBox {
  private readonly key: Buffer;

  constructor(secret: string, purpose: string) {
    if (secret.length < 16) throw new Error('Session secret must have at least 16 characters');
    this.key = Buffer.from(hkdfSync('sha256', secret, 'vini-scrobbler', purpose, 32));
  }

  seal(payload: unknown): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')}`;
  }

  /** Returns the parsed JSON, or `null` for anything invalid or tampered with. */
  open(value: string | undefined): unknown {
    if (!value?.startsWith(`${VERSION}.`)) return null;
    try {
      const raw = Buffer.from(value.slice(VERSION.length + 1), 'base64url');
      if (raw.length <= IV_BYTES + TAG_BYTES) return null;
      const decipher = createDecipheriv(ALGORITHM, this.key, raw.subarray(0, IV_BYTES));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const json = Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
      return JSON.parse(json) as unknown;
    } catch {
      return null;
    }
  }
}
