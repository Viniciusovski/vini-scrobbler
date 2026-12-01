import type { HistoryItem } from '@features/history/domain/history.models';
import type { ScrobbleItem, ScrobbleStatus } from './scrobble.models';

export type SubmissionPhase = 'idle' | 'submitting' | 'finished';

export interface SubmissionProgress {
  readonly total: number;
  readonly processed: number;
  readonly accepted: number;
  readonly ignored: number;
  readonly failed: number;
  readonly percent: number;
}

export interface SubmissionSummary {
  readonly accepted: number;
  readonly ignored: number;
  readonly failed: number;
  readonly notSent: number;
  readonly cancelled: boolean;
  readonly haltReason: string | null;
}

export const EMPTY_SUMMARY: SubmissionSummary = { accepted: 0, ignored: 0, failed: 0, notSent: 0, cancelled: false, haltReason: null };

/** Status changes the submission engine reports for one item. */
export interface ItemUpdate {
  readonly id: string;
  readonly status: ScrobbleStatus;
  readonly message?: string | null;
  readonly corrected?: boolean;
}

/** Stream of facts produced while a run is in progress (consumers fold them into their state). */
export type SubmissionEvent =
  | { readonly type: 'sending'; readonly ids: readonly string[]; readonly batch: number; readonly batches: number }
  | { readonly type: 'retrying'; readonly ids: readonly string[]; readonly attempt: number; readonly delayMs: number; readonly reason: string }
  | { readonly type: 'settled'; readonly updates: readonly ItemUpdate[] }
  | { readonly type: 'halted'; readonly reason: string };

/** Items a run may (re)send. */
export const SENDABLE_STATUSES: ReadonlySet<ScrobbleStatus> = new Set(['pending', 'failed']);

export function applyUpdates(items: readonly ScrobbleItem[], updates: readonly ItemUpdate[]): ScrobbleItem[] {
  const byId = new Map(updates.map((update) => [update.id, update]));
  return items.map((item) => {
    const update = byId.get(item.id);
    return update ? { ...item, ...update } : item;
  });
}

/** Progress of the items that belong to one run. */
export function computeProgress(items: readonly ScrobbleItem[], runIds: ReadonlySet<string>): SubmissionProgress {
  let accepted = 0;
  let ignored = 0;
  let failed = 0;
  for (const item of items) {
    if (!runIds.has(item.id)) continue;
    if (item.status === 'accepted') accepted++;
    else if (item.status === 'ignored') ignored++;
    else if (item.status === 'failed') failed++;
  }
  const processed = accepted + ignored + failed;
  const total = runIds.size;
  return { total, processed, accepted, ignored, failed, percent: total === 0 ? 0 : Math.round((processed / total) * 100) };
}

/** Anything still "sending" when a run ends was interrupted before Last.fm answered. */
export function settleInterrupted(items: readonly ScrobbleItem[]): ScrobbleItem[] {
  return items.map((item) =>
    item.status === 'sending' ? { ...item, status: 'pending', message: 'Envio interrompido — confira no Last.fm antes de reenviar' } : item,
  );
}

export function summarize(items: readonly ScrobbleItem[], runIds: ReadonlySet<string>, cancelled: boolean, haltReason: string | null): SubmissionSummary {
  const progress = computeProgress(items, runIds);
  return {
    accepted: progress.accepted,
    ignored: progress.ignored,
    failed: progress.failed,
    notSent: items.filter((item) => runIds.has(item.id) && item.status === 'pending').length,
    cancelled,
    haltReason: cancelled ? 'Envio cancelado pelo usuário.' : haltReason,
  };
}

export function toHistoryItem(item: ScrobbleItem): HistoryItem {
  return {
    artist: item.artist,
    track: item.track,
    album: item.album,
    timestamp: item.timestamp,
    status: item.status === 'sending' ? 'pending' : item.status,
    message: item.message,
  };
}
