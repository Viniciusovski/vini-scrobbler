import { createHash } from 'node:crypto';

/** Parameters that Last.fm explicitly excludes from the signature base string. */
const UNSIGNED_PARAMS: ReadonlySet<string> = new Set(['format', 'callback']);

/**
 * Builds the `api_sig` for an authenticated Last.fm call.
 *
 * Rules (Last.fm auth spec):
 *  1. Take every request parameter except `format` and `callback`.
 *  2. Order them alphabetically by name.
 *  3. Concatenate `<name><value>` pairs with no separators.
 *  4. Append the shared secret.
 *  5. MD5 the UTF-8 encoded string and hex-encode it (32 chars).
 */
export function buildApiSignature(params: Readonly<Record<string, string>>, sharedSecret: string): string {
  const base = Object.keys(params)
    .filter((key) => !UNSIGNED_PARAMS.has(key))
    // Code-point ordering, so array params like "artist[10]" sort the same way Last.fm does.
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => `${key}${params[key]}`)
    .join('');

  return createHash('md5')
    .update(base + sharedSecret, 'utf8')
    .digest('hex');
}
