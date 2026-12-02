import { TestBed } from '@angular/core/testing';
import { makeTrack } from '@testing/spotify-api.mock';
import { TEST_NOW, provideTestDefaults } from '@testing/test-providers';
import { parsePlaylistReference } from './playlist-reference';
import { PlaylistScrobblePlanner } from './playlist-scrobble-planner';
import { SPOTIFY_CALLBACK_MESSAGES, isSpotifyCallbackError, primaryArtist, type PlaylistScrobbleOptions } from './spotify.models';

const ID = '37i9dQZF1DXcBWIGoYBM5M';
const nowUnix = Math.floor(TEST_NOW.getTime() / 1000);

describe('parsePlaylistReference', () => {
  it.each([
    [ID, ID],
    [`  ${ID}  `, ID],
    [`spotify:playlist:${ID}`, ID],
    [`spotify:user:vini:playlist:${ID}`, ID],
    [`https://open.spotify.com/playlist/${ID}`, ID],
    [`https://open.spotify.com/playlist/${ID}?si=abc123&pi=x`, ID],
    [`https://open.spotify.com/intl-pt/playlist/${ID}`, ID],
    [`https://open.spotify.com/user/vini/playlist/${ID}/`, ID],
    [`http://OPEN.SPOTIFY.COM/playlist/${ID}#top`, ID],
  ])('extracts the id from %s', (input, expected) => {
    expect(parsePlaylistReference(input)).toBe(expected);
  });

  it.each([
    '',
    'not a playlist',
    'https://open.spotify.com/album/37i9dQZF1DXcBWIGoYBM5M',
    'https://evil.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    '37i9dQZF1DXcBWIGoYBM5',
    `${ID}x`,
  ])('rejects %s', (input) => expect(parsePlaylistReference(input)).toBeNull());
});

describe('spotify models', () => {
  it('maps callback errors to messages and uses the primary artist', () => {
    expect(isSpotifyCallbackError('not_allowlisted')).toBe(true);
    expect(isSpotifyCallbackError('nope')).toBe(false);
    expect(isSpotifyCallbackError(undefined)).toBe(false);
    expect(SPOTIFY_CALLBACK_MESSAGES.not_allowlisted).toContain('User Management');
    expect(primaryArtist(makeTrack(0))).toBe('Artist 1');
    expect(primaryArtist({ artists: [] })).toBe('');
  });
});

describe('PlaylistScrobblePlanner', () => {
  let planner: PlaylistScrobblePlanner;
  const options = (overrides: Partial<PlaylistScrobbleOptions> = {}): PlaylistScrobbleOptions => ({
    repetitions: 1,
    mode: 'end-now',
    anchor: null,
    gapSeconds: 0,
    ...overrides,
  });
  const tracks = (count: number, durationMs = 200_000) => Array.from({ length: count }, (_, i) => makeTrack(i, { durationMs }));

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideTestDefaults() });
    planner = TestBed.inject(PlaylistScrobblePlanner);
  });

  it('repeats the selection: 10 tracks × 5 = 50 scrobbles in playlist order', () => {
    const plan = planner.plan(tracks(10), options({ repetitions: 5 }), TEST_NOW);
    expect(plan.valid).toBe(true);
    expect(plan.items.length).toBe(50);
    expect(plan.stats).toEqual(expect.objectContaining({ tracks: 10, repetitions: 5, scrobbles: 50, spanSeconds: 50 * 200, skippedShort: 0 }));
    expect(plan.items.slice(0, 11).map((i) => i.track)).toEqual([...Array.from({ length: 10 }, (_, i) => `Song ${i + 1}`), 'Song 1']);
    expect(plan.items[0]).toEqual(
      expect.objectContaining({ artist: 'Artist 1', album: 'Album 1', albumArtist: 'Artist 1', durationSeconds: 200, status: 'pending' }),
    );
  });

  it('ends "now" by default with contiguous, non-overlapping plays', () => {
    const plan = planner.plan(tracks(3), options({ repetitions: 2, gapSeconds: 10 }), TEST_NOW);
    const stamps = plan.items.map((i) => i.timestamp);
    expect(plan.stats!.end).toBe(nowUnix);
    expect(stamps[0]).toBe(nowUnix - (6 * 200 + 5 * 10));
    for (let i = 1; i < stamps.length; i++) expect(stamps[i]! - stamps[i - 1]!).toBe(210);
  });

  it('honours "end at" and "start at" anchors', () => {
    const anchor = new Date(TEST_NOW.getTime() - 3 * 3600_000);
    const anchorUnix = Math.floor(anchor.getTime() / 1000);
    expect(planner.plan(tracks(2), options({ mode: 'end-at', anchor }), TEST_NOW).stats!.end).toBe(anchorUnix);
    expect(planner.plan(tracks(2), options({ mode: 'start-at', anchor }), TEST_NOW).items[0]!.timestamp).toBe(anchorUnix);
    expect(planner.plan(tracks(2), options({ mode: 'start-at', anchor: null }), TEST_NOW).issues[0]!.code).toBe('anchor');
  });

  it('uses each track real duration', () => {
    const plan = planner.plan([makeTrack(0, { durationMs: 100_400 }), makeTrack(1, { durationMs: 300_000 })], options(), TEST_NOW);
    expect(plan.items.map((i) => i.durationSeconds)).toEqual([100, 300]);
    expect(plan.items[1]!.timestamp - plan.items[0]!.timestamp).toBe(100);
  });

  it('blocks timestamps in the future (RN12)', () => {
    const plan = planner.plan(tracks(5), options({ mode: 'start-at', anchor: new Date(TEST_NOW.getTime() - 60_000) }), TEST_NOW);
    expect(plan.valid).toBe(false);
    expect(plan.items).toEqual([]);
    expect(plan.issues.map((i) => i.code)).toContain('future');
  });

  it('blocks timestamps older than 14 days minus the safety margin (RN12)', () => {
    const anchor = new Date(TEST_NOW.getTime() - 14 * 86_400_000 + 10 * 60_000);
    const plan = planner.plan(tracks(1), options({ mode: 'start-at', anchor }), TEST_NOW);
    expect(plan.issues.map((i) => i.code)).toEqual(['too-old']);
    expect(plan.issues[0]!.message).toContain('14 dias');
  });

  it('validates selection size, repetitions and the daily limit (RN03, RN06, RN09)', () => {
    expect(planner.plan([], options(), TEST_NOW).issues[0]!.code).toBe('empty-selection');
    // No track limit: 150 tracks are fine as long as the daily cap is respected.
    expect(planner.plan(tracks(150), options(), TEST_NOW).items.length).toBe(150);
    expect(planner.plan(tracks(1), options({ repetitions: 0 }), TEST_NOW).issues[0]!.code).toBe('repetitions');
    expect(planner.plan(tracks(1), options({ repetitions: 51 }), TEST_NOW).issues[0]!.code).toBe('repetitions');
    const overLimit = planner.plan(tracks(100, 60_000), options({ repetitions: 29 }), TEST_NOW);
    expect(overLimit.issues[0]).toEqual(expect.objectContaining({ code: 'daily-limit', severity: 'error' }));
    expect(overLimit.stats).toBeNull();
  });

  it('skips tracks of 30 seconds or less with a warning', () => {
    const plan = planner.plan([makeTrack(0, { durationMs: 25_000 }), makeTrack(1)], options({ repetitions: 2 }), TEST_NOW);
    expect(plan.valid).toBe(true);
    expect(plan.items.length).toBe(2);
    expect(plan.issues[0]).toEqual(expect.objectContaining({ severity: 'warning', code: 'short-tracks' }));
    expect(planner.plan([makeTrack(0, { durationMs: 10_000 })], options(), TEST_NOW).issues.at(-1)!.code).toBe('empty-selection');
  });
});
