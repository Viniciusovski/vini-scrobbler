import type {
  SpotifyOwnerDto,
  SpotifyPlaylistDetailsDto,
  SpotifyPlaylistPageDto,
  SpotifyPlaylistSummaryDto,
  SpotifyProfileDto,
  SpotifyTrackDto,
} from '../contracts/api.contracts.js';
import type { SpImage, SpOwner, SpPaging, SpPlaylistEntry, SpSimplifiedPlaylist, SpUser } from './spotify.types.js';

/** Spotify lists images widest first; `null`/empty arrays are common (no cover). */
export function pickImage(images: readonly SpImage[] | null | undefined): string | null {
  return images?.find((image) => !!image.url)?.url ?? null;
}

function mapOwner(owner: SpOwner): SpotifyOwnerDto {
  return { id: owner.id, displayName: owner.display_name?.trim() || owner.id };
}

export function mapProfile(user: SpUser): SpotifyProfileDto {
  return {
    id: user.id,
    displayName: user.display_name?.trim() || user.id,
    imageUrl: pickImage(user.images),
    profileUrl: user.external_urls?.spotify ?? null,
  };
}

/** `items.total` is the current field; `tracks.total` is its deprecated alias. */
function trackCount(playlist: SpSimplifiedPlaylist): number | null {
  return playlist.items?.total ?? playlist.tracks?.total ?? null;
}

export function mapPlaylistSummary(playlist: SpSimplifiedPlaylist, currentUserId: string): SpotifyPlaylistSummaryDto {
  return {
    id: playlist.id,
    name: playlist.name,
    imageUrl: pickImage(playlist.images),
    owner: mapOwner(playlist.owner),
    trackCount: trackCount(playlist),
    isOwner: playlist.owner.id === currentUserId,
    collaborative: playlist.collaborative ?? false,
    public: playlist.public ?? null,
    snapshotId: playlist.snapshot_id,
  };
}

export function mapPlaylistPage(page: SpPaging<SpSimplifiedPlaylist | null>, currentUserId: string): SpotifyPlaylistPageDto {
  return {
    // Spotify occasionally returns `null` entries for playlists that were deleted mid-request.
    items: page.items.filter((p): p is SpSimplifiedPlaylist => !!p).map((p) => mapPlaylistSummary(p, currentUserId)),
    total: page.total,
    offset: page.offset,
    limit: page.limit,
    nextOffset: page.next ? page.offset + page.limit : null,
  };
}

export interface MappedEntries {
  readonly tracks: SpotifyTrackDto[];
  readonly episodes: number;
  readonly unavailable: number;
}

/**
 * Keeps only music tracks. Episodes (podcasts) are not scrobblable; `null` media objects are
 * tracks that are no longer available. Local files are kept: they carry name/artist metadata.
 */
export function mapEntries(entries: readonly (SpPlaylistEntry | null)[], firstPosition: number): MappedEntries {
  const tracks: SpotifyTrackDto[] = [];
  let episodes = 0;
  let unavailable = 0;

  entries.forEach((entry, index) => {
    const media = entry?.item ?? entry?.track ?? null;
    if (!media) {
      unavailable++;
      return;
    }
    if (media.type === 'episode') {
      episodes++;
      return;
    }
    const artists = (media.artists ?? []).map((artist) => artist.name?.trim()).filter((name): name is string => !!name);
    const name = media.name?.trim();
    if (!name || artists.length === 0 || !(media.duration_ms > 0)) {
      unavailable++;
      return;
    }
    tracks.push({
      position: firstPosition + index,
      id: media.id ?? null,
      name,
      artists,
      album: media.album?.name?.trim() || null,
      albumArtist: media.album?.artists?.[0]?.name?.trim() || null,
      durationMs: media.duration_ms,
      imageUrl: pickImage(media.album?.images),
      isLocal: media.is_local ?? entry?.is_local ?? false,
      explicit: media.explicit ?? false,
    });
  });

  return { tracks, episodes, unavailable };
}

export function buildPlaylistDetails(playlist: SpSimplifiedPlaylist, totalItems: number, entries: MappedEntries, itemLimit: number): SpotifyPlaylistDetailsDto {
  return {
    id: playlist.id,
    name: playlist.name,
    description: stripHtml(playlist.description),
    imageUrl: pickImage(playlist.images),
    externalUrl: playlist.external_urls?.spotify ?? null,
    owner: mapOwner(playlist.owner),
    snapshotId: playlist.snapshot_id,
    totalItems,
    tracks: entries.tracks,
    itemLimit,
    truncated: totalItems > itemLimit,
    skipped: { episodes: entries.episodes, unavailable: entries.unavailable },
  };
}

/** Playlist descriptions may contain HTML entities and anchor tags. */
export function stripHtml(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
  return text || null;
}
