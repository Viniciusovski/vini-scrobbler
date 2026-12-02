import type {
  IgnoredCode,
  RecentScrobblesPageDto,
  ScrobbleBatchResponseDto,
  ScrobbleInputDto,
  SessionUserDto,
  TrackInfoDto,
  TrackSuggestionDto,
} from '../contracts/api.contracts.js';
import type {
  LfmImage,
  LfmRecentTracksResponse,
  LfmScrobbleResponse,
  LfmText,
  LfmTrackInfoResponse,
  LfmTrackSearchResponse,
  LfmUserInfoResponse,
} from './lastfm.types.js';

const IGNORED_MESSAGES: Readonly<Record<IgnoredCode, string | null>> = {
  0: null,
  1: 'Artista ignorado pelo Last.fm',
  2: 'Faixa ignorada pelo Last.fm',
  3: 'Data muito antiga para o Last.fm',
  4: 'Data no futuro',
  5: 'Limite diário de scrobbles atingido',
};

function toArray<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? (value as readonly T[]) : [value as T];
}

function text(value: LfmText | undefined): string {
  return (value?.['#text'] ?? '').trim();
}

function isCorrected(value: LfmText | undefined): boolean {
  return String(value?.corrected ?? '0') === '1';
}

function toIgnoredCode(raw: string | number | undefined): IgnoredCode {
  const code = Number(raw ?? 0);
  return (code >= 0 && code <= 5 ? code : 0) as IgnoredCode;
}

function toNumberOrNull(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Picks the largest non-empty image (Last.fm lists them small → mega). */
export function pickImage(images: readonly LfmImage[] | undefined): string | null {
  const url = [...(images ?? [])].reverse().find((image) => image['#text'])?.['#text'];
  return url ?? null;
}

/**
 * Normalises a `track.scrobble` response.
 * Results come back in the same order as the request's array indexes.
 */
export function mapScrobbleResponse(response: LfmScrobbleResponse, sent: readonly ScrobbleInputDto[]): ScrobbleBatchResponseDto {
  const entries = toArray(response.scrobbles.scrobble);

  const results = sent.map((input, index) => {
    const entry = entries[index];
    if (!entry) {
      return {
        index,
        accepted: false,
        ignoredCode: 0 as IgnoredCode,
        ignoredMessage: 'Sem resposta do Last.fm para este item',
        artist: input.artist,
        track: input.track,
        album: input.album ?? null,
        timestamp: input.timestamp,
        corrected: false,
      };
    }
    const ignoredCode = toIgnoredCode(entry.ignoredMessage?.code);
    return {
      index,
      accepted: ignoredCode === 0,
      ignoredCode,
      ignoredMessage: ignoredCode === 0 ? null : entry.ignoredMessage?.['#text']?.trim() || IGNORED_MESSAGES[ignoredCode],
      artist: text(entry.artist) || input.artist,
      track: text(entry.track) || input.track,
      album: text(entry.album) || input.album || null,
      timestamp: Number(entry.timestamp) || input.timestamp,
      corrected: isCorrected(entry.artist) || isCorrected(entry.track) || isCorrected(entry.album),
    };
  });

  const accepted = results.filter((result) => result.accepted).length;
  return { accepted, ignored: results.length - accepted, results };
}

export function mapTrackInfo(response: LfmTrackInfoResponse): TrackInfoDto {
  const { track } = response;
  const durationMs = toNumberOrNull(track.duration);
  return {
    source: 'lastfm',
    artist: track.artist.name,
    track: track.name,
    album: track.album?.title?.trim() || null,
    albumArtist: track.album?.artist?.trim() || null,
    durationSeconds: durationMs && durationMs > 0 ? Math.round(durationMs / 1000) : null,
    imageUrl: pickImage(track.album?.image),
  };
}

export function mapTrackSearch(response: LfmTrackSearchResponse): TrackSuggestionDto[] {
  return toArray(response.results?.trackmatches?.track).map((match) => ({
    source: 'lastfm' as const,
    artist: match.artist,
    track: match.name,
    listeners: toNumberOrNull(match.listeners),
    imageUrl: pickImage(match.image),
  }));
}

export function mapRecentTracks(response: LfmRecentTracksResponse): RecentScrobblesPageDto {
  const attr = response.recenttracks['@attr'];
  const items = toArray(response.recenttracks.track).map((entry) => {
    const nowPlaying = String(entry['@attr']?.nowplaying ?? '') === 'true';
    const uts = toNumberOrNull(entry.date?.uts);
    return {
      artist: text(entry.artist) || entry.artist?.name?.trim() || '',
      track: entry.name.trim(),
      album: text(entry.album) || null,
      timestamp: nowPlaying ? null : uts,
      nowPlaying,
      imageUrl: pickImage(entry.image),
      url: entry.url ?? null,
    };
  });
  return {
    items: items.filter((item) => item.artist && item.track),
    page: toNumberOrNull(attr?.page) ?? 1,
    totalPages: toNumberOrNull(attr?.totalPages) ?? 1,
    total: toNumberOrNull(attr?.total) ?? items.length,
  };
}

export function mapUserInfo(response: LfmUserInfoResponse): SessionUserDto {
  const { user } = response;
  return {
    name: user.name,
    realName: user.realname?.trim() || null,
    profileUrl: user.url ?? null,
    avatarUrl: pickImage(user.image),
    playCount: toNumberOrNull(user.playcount),
  };
}

/** Expands a batch into Last.fm's array notation: artist[0], track[0], timestamp[0], ... */
export function toScrobbleParams(scrobbles: readonly ScrobbleInputDto[]): Record<string, string> {
  const params: Record<string, string> = {};
  scrobbles.forEach((scrobble, i) => {
    params[`artist[${i}]`] = scrobble.artist;
    params[`track[${i}]`] = scrobble.track;
    params[`timestamp[${i}]`] = String(scrobble.timestamp);
    params[`chosenByUser[${i}]`] = '1';
    if (scrobble.album) params[`album[${i}]`] = scrobble.album;
    if (scrobble.albumArtist) params[`albumArtist[${i}]`] = scrobble.albumArtist;
    if (scrobble.duration) params[`duration[${i}]`] = String(scrobble.duration);
  });
  return params;
}
