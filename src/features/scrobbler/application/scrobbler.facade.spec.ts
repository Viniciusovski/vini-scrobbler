import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AppError } from '@core/errors/app-error';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HistoryFacade } from '@features/history/application/history.facade';
import { batchResult, createLastFmMock, unauthorizedError, unavailableError, type LastFmMock } from '@testing/lastfm-api.mock';
import { provideTestDefaults } from '@testing/test-providers';
import { NEVER, of } from 'rxjs';
import type { ScrobblePlanRequest } from '../domain/scrobble.models';
import { ScrobblerFacade } from './scrobbler.facade';

describe('ScrobblerFacade', () => {
  let facade: ScrobblerFacade;
  let mock: LastFmMock;
  let history: HistoryFacade;

  const request = (quantity: number, overrides: Partial<ScrobblePlanRequest> = {}): ScrobblePlanRequest => ({
    artist: 'Metallica',
    track: 'Nothing Else Matters',
    album: 'Metallica',
    albumArtist: null,
    anchor: new Date(2024, 11, 31, 0, 0),
    quantity,
    durationSeconds: 60,
    gapSeconds: 0,
    mode: 'forward',
    ...overrides,
  });

  beforeEach(async () => {
    mock = createLastFmMock();
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), provideRouter([]), ...mock.providers] });
    await TestBed.inject(AuthFacade).init();
    facade = TestBed.inject(ScrobblerFacade);
    history = TestBed.inject(HistoryFacade);
    TestBed.tick();
  });

  it('adds a valid plan to the queue, sorted by time', () => {
    facade.addToQueue(request(2, { anchor: new Date(2025, 0, 2) }));
    facade.addToQueue(request(3));
    const items = facade.items();
    expect(items.length).toBe(5);
    expect(items.map((i) => i.timestamp)).toEqual([...items.map((i) => i.timestamp)].sort((a, b) => a - b));
    expect(facade.counts()).toEqual(expect.objectContaining({ total: 5, pending: 5, sendable: 5 }));
    expect(facade.canSubmit()).toBe(true);
  });

  it('keeps the queue untouched when the plan is invalid and exposes the issues', () => {
    const plan = facade.addToQueue(request(5, { anchor: new Date(2030, 0, 1) }));
    expect(plan.valid).toBe(false);
    expect(facade.items().length).toBe(0);
    expect(facade.lastIssues()[0]!.code).toBe('future');
    facade.dismissIssues();
    expect(facade.lastIssues()).toEqual([]);
  });

  it('removes single items and clears the queue', () => {
    facade.addToQueue(request(3));
    facade.remove(facade.items()[0]!.id);
    expect(facade.items().length).toBe(2);
    facade.clearQueue();
    expect(facade.items().length).toBe(0);
    expect(facade.canSubmit()).toBe(false);
  });

  it('sends the queue in batches of 50 and records history', async () => {
    facade.addToQueue(request(120));
    const summary = await facade.submit();

    expect(mock.scrobbles.calls.map((c) => c.length)).toEqual([50, 50, 20]);
    expect(summary).toEqual({ accepted: 120, ignored: 0, failed: 0, notSent: 0, cancelled: false, haltReason: null });
    expect(facade.progress()).toEqual(expect.objectContaining({ total: 120, processed: 120, percent: 100 }));
    expect(facade.phase()).toBe('finished');
    expect(facade.hasCompleted()).toBe(true);
    expect(history.entries()[0]!.accepted).toBe(120);
  });

  it('marks ignored items with the Last.fm reason and corrected names', async () => {
    facade.addToQueue(request(2));
    mock.scrobbles.next((payload) => {
      const result = batchResult(payload, { 1: { code: 3, message: 'Data muito antiga' } });
      return of({ ...result, results: [{ ...result.results[0]!, corrected: true, artist: 'Metallica' }, result.results[1]!] });
    });
    const summary = await facade.submit();
    expect(summary.ignored).toBe(1);
    expect(facade.items()[1]!.message).toBe('Data muito antiga');
    expect(facade.items()[0]!.message).toContain('Corrigido');
  });

  it('flags items missing from the response as failed', async () => {
    facade.addToQueue(request(2));
    mock.scrobbles.next((payload) => of({ accepted: 1, ignored: 0, results: batchResult(payload).results.slice(0, 1) }));
    const summary = await facade.submit();
    expect(summary.failed).toBe(1);
  });

  it('retries a batch after a temporary failure (RN11)', async () => {
    facade.addToQueue(request(10));
    mock.scrobbles.failNext(unavailableError());
    const summary = await facade.submit();
    expect(mock.scrobbles.calls.length).toBe(2);
    expect(summary).toEqual(expect.objectContaining({ accepted: 10, failed: 0 }));
  });

  it('does not retry permanent failures', async () => {
    facade.addToQueue(request(2));
    mock.scrobbles.failNext(new AppError('validation', 'Dados inválidos', { status: 400 }));
    const summary = await facade.submit();
    expect(mock.scrobbles.calls.length).toBe(1);
    expect(summary.failed).toBe(2);
  });

  it('marks a failed batch per item once retries are exhausted and continues with the next batches', async () => {
    facade.addToQueue(request(60));
    mock.scrobbles.failNext(unavailableError()).failNext(unavailableError()).failNext(unavailableError());
    const summary = await facade.submit();
    expect(summary.failed).toBe(50);
    expect(summary.accepted).toBe(10);
    expect(
      facade
        .items()
        .filter((i) => i.status === 'failed')
        .every((i) => i.message === 'Last.fm indisponível'),
    ).toBe(true);

    // Re-sending only picks up failed items.
    const retry = await facade.submit();
    expect(mock.scrobbles.calls.at(-1)!.length).toBe(50);
    expect(retry.accepted).toBe(50);
  });

  it('halts the run on an expired session and leaves the rest pending', async () => {
    facade.addToQueue(request(120));
    mock.scrobbles.next((p) => of(batchResult(p))).failNext(unauthorizedError());
    const summary = await facade.submit();
    expect(mock.scrobbles.calls.length).toBe(2);
    expect(summary.accepted).toBe(50);
    expect(summary.failed).toBe(50);
    expect(summary.notSent).toBe(20);
    expect(summary.haltReason).toBe('Sessão expirada');
  });

  it('halts on configuration failures (HTTP 500)', async () => {
    facade.addToQueue(request(60));
    mock.scrobbles.failNext(new AppError('server', 'Falha de configuração', { status: 500 }));
    const summary = await facade.submit();
    expect(summary.notSent).toBe(10);
  });

  it('stops when Last.fm reports the daily limit (ignored code 5)', async () => {
    facade.addToQueue(request(70));
    mock.scrobbles.next((p) => of(batchResult(p, { 49: { code: 5, message: 'Limite diário' } })));
    const summary = await facade.submit();
    expect(mock.scrobbles.calls.length).toBe(1);
    expect(summary.haltReason).toContain('Limite diário');
    expect(facade.haltReason()).toContain('Limite diário');
  });

  it('cancels an in-flight run and keeps interrupted items pending', async () => {
    facade.addToQueue(request(3));
    mock.scrobbles.next(() => NEVER);
    const running = facade.submit();
    expect(facade.isSubmitting()).toBe(true);
    expect(facade.items().every((i) => i.status === 'sending')).toBe(true);

    facade.remove(facade.items()[0]!.id); // ignored while submitting
    facade.clearQueue();
    facade.clearCompleted();
    expect(facade.items().length).toBe(3);

    facade.cancel();
    const summary = await running;
    expect(summary.cancelled).toBe(true);
    expect(summary.notSent).toBe(3);
    expect(facade.items().every((i) => i.status === 'pending' && !!i.message)).toBe(true);
    expect(history.entries().length).toBe(0); // nothing processed → nothing recorded
  });

  it('resolves immediately when there is nothing to send', async () => {
    expect(await facade.submit()).toEqual(expect.objectContaining({ accepted: 0, cancelled: false }));
  });

  it('clears completed items and resets the run', async () => {
    facade.addToQueue(request(2));
    await facade.submit();
    facade.addToQueue(request(1, { anchor: new Date(2025, 0, 5) }));
    expect(facade.phase()).toBe('idle');
    facade.clearCompleted();
    expect(facade.items().length).toBe(1);
    expect(facade.progress().total).toBe(0);
  });
});
