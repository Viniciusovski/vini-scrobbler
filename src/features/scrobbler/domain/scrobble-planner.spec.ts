import { TestBed } from '@angular/core/testing';
import { makeItem } from '@testing/lastfm-api.mock';
import { TEST_CONFIG, TEST_NOW, provideTestDefaults } from '@testing/test-providers';
import { toUnixSeconds } from '@shared/utils/time.utils';
import { MIN_TRACK_SECONDS, ScrobblePlanner } from './scrobble-planner';
import { toPayload, type ScrobblePlanRequest } from './scrobble.models';

describe('ScrobblePlanner', () => {
  let planner: ScrobblePlanner;
  const anchor = new Date(2025, 0, 10, 10, 0, 0);
  const request = (overrides: Partial<ScrobblePlanRequest> = {}): ScrobblePlanRequest => ({
    artist: ' Metallica ',
    track: 'Nothing Else Matters',
    album: 'Metallica',
    albumArtist: null,
    anchor,
    quantity: 5,
    durationSeconds: 388,
    gapSeconds: 0,
    mode: 'forward',
    ...overrides,
  });

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideTestDefaults() });
    planner = TestBed.inject(ScrobblePlanner);
  });

  it('creates exactly N scrobbles spaced by the track duration (forward)', () => {
    const plan = planner.plan(request(), TEST_NOW);
    const start = toUnixSeconds(anchor);
    expect(plan.valid).toBeTrue();
    expect(plan.issues).toEqual([]);
    expect(plan.items.map((i) => i.timestamp)).toEqual([0, 1, 2, 3, 4].map((i) => start + i * 388));
    expect(plan.items[0]!.artist).toBe('Metallica');
    expect(plan.items.every((i) => i.status === 'pending')).toBeTrue();
    expect(new Set(plan.items.map((i) => i.id)).size).toBe(5);
  });

  it('adds the gap between plays', () => {
    const plan = planner.plan(request({ quantity: 2, gapSeconds: 12 }), TEST_NOW);
    expect(plan.items[1]!.timestamp - plan.items[0]!.timestamp).toBe(400);
  });

  it('stacks plays before the anchor in backward mode', () => {
    const plan = planner.plan(request({ mode: 'backward', quantity: 3 }), TEST_NOW);
    const end = toUnixSeconds(anchor);
    expect(plan.items.map((i) => i.timestamp)).toEqual([end - 3 * 388, end - 2 * 388, end - 388]);
  });

  it('enforces the 30-second minimum track length', () => {
    const plan = planner.plan(request({ durationSeconds: 5, quantity: 2 }), TEST_NOW);
    expect(plan.items[0]!.durationSeconds).toBe(MIN_TRACK_SECONDS);
  });

  it('rejects plans that would end in the future', () => {
    const plan = planner.plan(request({ anchor: new Date(2025, 0, 10, 11, 50), quantity: 5 }), TEST_NOW);
    expect(plan.valid).toBeFalse();
    expect(plan.items).toEqual([]);
    expect(plan.issues[0]!.code).toBe('future');
    expect(plan.issues[0]!.message).toContain('Terminando em');
  });

  it('gives a backward-specific hint for future anchors', () => {
    const plan = planner.plan(request({ anchor: new Date(2025, 0, 11, 0, 0), mode: 'backward' }), TEST_NOW);
    expect(plan.issues[0]!.message).toContain('horário final');
  });

  it('rejects invalid quantities', () => {
    expect(planner.plan(request({ quantity: 0 }), TEST_NOW).issues[0]!.code).toBe('quantity');
    expect(planner.plan(request({ quantity: 10_000 }), TEST_NOW).valid).toBeFalse();
  });

  it('rejects plans that overflow the queue', () => {
    const queue = Array.from({ length: 1999 }, (_, i) => makeItem({ id: `q${i}`, timestamp: i }));
    const plan = planner.plan(request({ quantity: 2 }), TEST_NOW, queue);
    expect(plan.issues[0]!.code).toBe('queue-full');
  });

  it('warns about scrobbles older than 14 days', () => {
    const plan = planner.plan(request({ anchor: new Date(2024, 11, 1, 10, 0) }), TEST_NOW);
    expect(plan.valid).toBeTrue();
    expect(plan.issues.map((i) => i.code)).toContain('too-old');
  });

  it('warns when the last 24h would exceed the daily limit', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: provideTestDefaults({ config: { ...TEST_CONFIG, scrobble: { ...TEST_CONFIG.scrobble, dailyScrobbleLimit: 4 } } }),
    });
    const limited = TestBed.inject(ScrobblePlanner);
    const queue = [makeItem({ id: 'a', timestamp: toUnixSeconds(TEST_NOW) - 60 })];
    expect(limited.plan(request({ quantity: 3 }), TEST_NOW, queue).issues.map((i) => i.code)).not.toContain('daily-limit');
    const plan = limited.plan(request({ quantity: 4 }), TEST_NOW, queue);
    expect(plan.valid).toBeTrue();
    expect(plan.issues.map((i) => i.code)).toContain('daily-limit');
  });

  it('warns about duplicate timestamps and overlaps', () => {
    const first = planner.plan(request(), TEST_NOW);
    expect(planner.plan(request(), TEST_NOW, first.items).issues.map((i) => i.code)).toContain('duplicate-timestamp');
    const shifted = planner.plan(request({ anchor: new Date(anchor.getTime() + 60_000) }), TEST_NOW, first.items);
    expect(shifted.issues.map((i) => i.code)).toContain('overlap');
  });

  it('converts items into BFF payloads', () => {
    const [item] = planner.plan(request({ quantity: 1, album: '  ' }), TEST_NOW).items;
    expect(item!.album).toBeNull();
    expect(toPayload(item!)).toEqual({ artist: 'Metallica', track: 'Nothing Else Matters', timestamp: item!.timestamp, duration: 388 });
    expect(toPayload({ ...item!, album: 'A', albumArtist: 'B' })).toEqual(jasmine.objectContaining({ album: 'A', albumArtist: 'B' }));
  });
});
