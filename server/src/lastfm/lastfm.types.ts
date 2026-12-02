/** Raw Last.fm JSON payloads (format=json). Only the fields we consume are typed. */

export interface LfmText {
  readonly '#text'?: string;
  readonly corrected?: string | number;
}

export interface LfmImage {
  readonly '#text': string;
  readonly size: string;
}

export interface LfmSessionResponse {
  readonly session: { readonly name: string; readonly key: string; readonly subscriber?: number | string };
}

export interface LfmScrobbleEntry {
  readonly artist: LfmText;
  readonly track: LfmText;
  readonly album?: LfmText;
  readonly albumArtist?: LfmText;
  readonly timestamp: string | number;
  readonly ignoredMessage?: { readonly code: string | number; readonly '#text'?: string };
}

export interface LfmScrobbleResponse {
  readonly scrobbles: {
    /** Last.fm returns an object (not an array) when a single track was sent. */
    readonly scrobble: LfmScrobbleEntry | readonly LfmScrobbleEntry[];
    readonly '@attr': { readonly accepted: number | string; readonly ignored: number | string };
  };
}

export interface LfmTrackInfoResponse {
  readonly track: {
    readonly name: string;
    readonly duration?: string | number;
    readonly url?: string;
    readonly artist: { readonly name: string };
    readonly album?: { readonly title?: string; readonly artist?: string; readonly image?: readonly LfmImage[] };
  };
}

export interface LfmTrackSearchResponse {
  readonly results: {
    readonly trackmatches: {
      readonly track:
        | readonly { readonly name: string; readonly artist: string; readonly listeners?: string; readonly image?: readonly LfmImage[] }[]
        | { readonly name: string; readonly artist: string; readonly listeners?: string; readonly image?: readonly LfmImage[] };
    };
  };
}

export interface LfmUserInfoResponse {
  readonly user: {
    readonly name: string;
    readonly realname?: string;
    readonly url?: string;
    readonly playcount?: string | number;
    readonly image?: readonly LfmImage[];
  };
}

export interface LfmRecentTrack {
  readonly name: string;
  readonly url?: string;
  readonly artist: LfmText & { readonly name?: string };
  readonly album?: LfmText;
  readonly image?: readonly LfmImage[];
  readonly date?: { readonly uts: string | number; readonly '#text'?: string };
  readonly '@attr'?: { readonly nowplaying?: string };
}

export interface LfmRecentTracksResponse {
  readonly recenttracks: {
    /** An object (not an array) when a single track is returned. */
    readonly track: LfmRecentTrack | readonly LfmRecentTrack[];
    readonly '@attr'?: { readonly page?: string; readonly totalPages?: string; readonly total?: string; readonly perPage?: string };
  };
}
