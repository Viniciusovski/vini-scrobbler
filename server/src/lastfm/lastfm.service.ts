import type {
  RecentScrobblesPageDto,
  ScrobbleBatchResponseDto,
  ScrobbleInputDto,
  SessionUserDto,
  TrackInfoDto,
  TrackSuggestionDto,
} from '../contracts/api.contracts.js';
import type { LastFmClient } from './lastfm-client.js';
import { LastFmApiError, LastFmErrorCode } from './lastfm-error.js';
import { mapRecentTracks, mapScrobbleResponse, mapTrackInfo, mapTrackSearch, mapUserInfo, toScrobbleParams } from './lastfm.mapper.js';
import type {
  LfmRecentTracksResponse,
  LfmScrobbleResponse,
  LfmSessionResponse,
  LfmTrackInfoResponse,
  LfmTrackSearchResponse,
  LfmUserInfoResponse,
} from './lastfm.types.js';

/** Last.fm accepts at most 50 scrobbles per track.scrobble call. */
export const MAX_SCROBBLES_PER_REQUEST = 50;

export interface LastFmSession {
  readonly name: string;
  readonly key: string;
}

/** Use-case level operations over the Last.fm API (repository for the BFF routes). */
export class LastFmService {
  constructor(
    private readonly client: LastFmClient,
    private readonly authUrl: string,
  ) {}

  /** Web-auth step 1: URL the user is sent to in order to grant access. */
  buildAuthorizeUrl(callbackUrl: string): string {
    const url = new URL(this.authUrl);
    url.searchParams.set('api_key', this.client.apiKey);
    url.searchParams.set('cb', callbackUrl);
    return url.toString();
  }

  /** Web-auth step 2: exchange the one-shot token (valid 60 min) for a non-expiring session key. */
  async getSession(token: string): Promise<LastFmSession> {
    const response = await this.client.call<LfmSessionResponse>('auth.getSession', { token }, { signed: true, retry: false });
    return { name: response.session.name, key: response.session.key };
  }

  async getUserInfo(username: string): Promise<SessionUserDto> {
    const response = await this.client.call<LfmUserInfoResponse>('user.getInfo', { user: username });
    return mapUserInfo(response);
  }

  async scrobble(sessionKey: string, scrobbles: readonly ScrobbleInputDto[]): Promise<ScrobbleBatchResponseDto> {
    if (scrobbles.length === 0 || scrobbles.length > MAX_SCROBBLES_PER_REQUEST) {
      throw new LastFmApiError(LastFmErrorCode.InvalidParameters, `A batch must contain between 1 and ${MAX_SCROBBLES_PER_REQUEST} scrobbles`);
    }
    const response = await this.client.call<LfmScrobbleResponse>(
      'track.scrobble',
      { ...toScrobbleParams(scrobbles), sk: sessionKey },
      { signed: true, httpMethod: 'POST' },
    );
    return mapScrobbleResponse(response, scrobbles);
  }

  async getTrackInfo(artist: string, track: string): Promise<TrackInfoDto | null> {
    try {
      const response = await this.client.call<LfmTrackInfoResponse>('track.getInfo', { artist, track, autocorrect: '1' });
      return mapTrackInfo(response);
    } catch (error) {
      if (error instanceof LastFmApiError && (error.code === LastFmErrorCode.InvalidParameters || error.code === LastFmErrorCode.InvalidResource)) {
        return null; // "Track not found" is a normal outcome for lookups.
      }
      throw error;
    }
  }

  /** The user's listening history, newest first (user.getRecentTracks, max 200 per page). */
  async getRecentTracks(username: string, page: number, limit: number): Promise<RecentScrobblesPageDto> {
    const response = await this.client.call<LfmRecentTracksResponse>('user.getRecentTracks', { user: username, page: String(page), limit: String(limit) });
    return mapRecentTracks(response);
  }

  async searchTracks(query: string, limit: number): Promise<TrackSuggestionDto[]> {
    const response = await this.client.call<LfmTrackSearchResponse>('track.search', { track: query, limit: String(limit) });
    return mapTrackSearch(response);
  }
}
