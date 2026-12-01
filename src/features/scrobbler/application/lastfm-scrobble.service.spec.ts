import { TestBed } from '@angular/core/testing';
import { AppError } from '@core/errors/app-error';
import { batchResult, createLastFmMock, makeItem, unauthorizedError, unavailableError, type LastFmMock } from '@testing/lastfm-api.mock';
import { TEST_CONFIG, TEST_NOW, provideTestDefaults } from '@testing/test-providers';
import { lastValueFrom, of, toArray } from 'rxjs';
import type { ScrobbleItem } from '../domain/scrobble.models';
import type { SubmissionEvent } from '../domain/submission.models';
import { LastFmScrobbleService } from './lastfm-scrobble.service';

const nowUnix = Math.floor(TEST_NOW.getTime() / 1000);
const items = (count: number): ScrobbleItem[] => Array.from({ length: count }, (_, i) => makeItem({ id: `i${i}`, timestamp: nowUnix - 3600 + i * 10 }));

describe('LastFmScrobbleService', () => {
  let service: LastFmScrobbleService;
  let mock: LastFmMock;

  const run = (input: readonly ScrobbleItem[]): Promise<SubmissionEvent[]> => lastValueFrom(service.submit(input).pipe(toArray()));
  const settled = (events: SubmissionEvent[]) => events.flatMap((e) => (e.type === 'settled' ? e.updates : []));

  beforeEach(() => {
    mock = createLastFmMock();
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), ...mock.providers] });
    service = TestBed.inject(LastFmScrobbleService);
  });

  it('sends ≤ 50-item batches sequentially and reports each step', async () => {
    const events = await run(items(120));
    expect(mock.scrobbles.calls.map((c) => c.length)).toEqual([50, 50, 20]);
    expect(events.filter((e) => e.type === 'sending').map((e) => (e.type === 'sending' ? [e.batch, e.batches] : null))).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    expect(settled(events).every((u) => u.status === 'accepted')).toBe(true);
  });

  it('maps ignored items, corrections and missing answers', async () => {
    mock.scrobbles.next((payload) => {
      const result = batchResult(payload, { 1: { code: 3, message: 'Too old' } });
      return of({ ...result, results: [{ ...result.results[0]!, corrected: true }, result.results[1]!] });
    });
    const updates = settled(await run(items(3)));
    expect(updates[0]).toEqual(expect.objectContaining({ status: 'accepted', corrected: true }));
    expect(updates[0]!.message).toContain('Corrigido');
    expect(updates[1]).toEqual(expect.objectContaining({ status: 'ignored', message: 'Too old' }));
    expect(updates[2]).toEqual(expect.objectContaining({ status: 'failed', message: 'Sem resposta do Last.fm para este item' }));
  });

  it('retries temporary failures with backoff and honours Retry-After (RN11)', async () => {
    mock.scrobbles
      .failNext(unavailableError())
      .failNext(new AppError('rate-limited', 'Muitas requisições', { status: 429, retryable: true, retryAfterSeconds: 120 }));
    const events = await run(items(2));
    const retries = events.filter((e) => e.type === 'retrying');
    expect(retries.map((e) => (e.type === 'retrying' ? [e.attempt, e.delayMs] : null))).toEqual([
      [1, TEST_CONFIG.scrobble.batchRetryBaseDelayMs],
      [2, TEST_CONFIG.scrobble.batchRetryMaxDelayMs],
    ]);
    expect(settled(events).every((u) => u.status === 'accepted')).toBe(true);
  });

  it('gives up after the configured retries and moves on', async () => {
    for (let i = 0; i <= TEST_CONFIG.scrobble.batchRetries; i++) mock.scrobbles.failNext(unavailableError());
    const updates = settled(await run(items(60)));
    expect(updates.filter((u) => u.status === 'failed').length).toBe(50);
    expect(updates.filter((u) => u.status === 'accepted').length).toBe(10);
  });

  it('halts on fatal failures and on the daily limit', async () => {
    mock.scrobbles.failNext(unauthorizedError());
    const halted = await run(items(60));
    expect(halted.at(-1)).toEqual({ type: 'halted', reason: 'Sessão expirada' });
    expect(mock.scrobbles.calls.length).toBe(1);

    mock.scrobbles.next((p) => of(batchResult(p, { 0: { code: 5, message: 'Limite' } })));
    const limited = await run(items(60));
    expect(limited.at(-1)?.type).toBe('halted');
  });

  it('does not treat a Spotify 401 as a fatal Last.fm failure', async () => {
    mock.scrobbles.failNext(new AppError('unauthorized', 'x', { status: 401, code: 'spotify_unauthenticated' }));
    const events = await run(items(1));
    expect(events.some((e) => e.type === 'halted')).toBe(false);
  });

  it('validates Last.fm limits before sending (RN09, RN12)', () => {
    expect(service.validate(items(3), TEST_NOW)).toEqual([]);
    expect(service.validate([makeItem({ timestamp: nowUnix + 3600 })], TEST_NOW)[0]!.code).toBe('future');
    expect(service.validate([makeItem({ timestamp: nowUnix - 15 * 86_400 })], TEST_NOW)[0]!.code).toBe('too-old');
    const tooMany = Array.from({ length: TEST_CONFIG.scrobble.dailyScrobbleLimit + 1 }, (_, i) => makeItem({ id: `x${i}`, timestamp: nowUnix - 60 }));
    expect(service.validate(tooMany, TEST_NOW).map((i) => i.code)).toEqual(['daily-limit']);
  });
});
