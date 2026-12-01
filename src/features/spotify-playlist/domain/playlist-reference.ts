const ID = '[A-Za-z0-9]{22}';
const PATTERNS: readonly RegExp[] = [
  new RegExp(`^(${ID})$`),
  new RegExp(`^spotify:(?:user:[^:]+:)?playlist:(${ID})$`),
  new RegExp(`^https?://open\\.spotify\\.com/(?:intl-[a-z]{2}(?:-[a-z]{2})?/)?(?:user/[^/]+/)?playlist/(${ID})(?:[/?#].*)?$`, 'i'),
];

/**
 * Extracts a playlist id from what users paste: the share link
 * (`https://open.spotify.com/playlist/{id}?si=…`, including `/intl-pt/`), the URI
 * (`spotify:playlist:{id}`) or the bare 22-character id. Returns `null` otherwise.
 */
export function parsePlaylistReference(input: string): string | null {
  const value = input.trim();
  for (const pattern of PATTERNS) {
    const match = pattern.exec(value);
    if (match?.[1]) return match[1];
  }
  return null;
}
