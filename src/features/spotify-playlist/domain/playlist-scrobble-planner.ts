import { Injectable, inject } from '@angular/core';
import { ID_GENERATOR } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { MIN_TRACK_SECONDS } from '@features/scrobbler/domain/scrobble-planner';
import type { PlanIssue, ScrobbleItem, ScrobblePlan } from '@features/scrobbler/domain/scrobble.models';
import { fromUnixSeconds, toUnixSeconds } from '@shared/utils/time.utils';
import { primaryArtist, type PlaylistScrobbleOptions, type PlaylistTrack } from './spotify.models';

const DAY_SECONDS = 86_400;
const formatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const fmt = (unix: number): string => formatter.format(fromUnixSeconds(unix));

export interface PlaylistPlanStats {
  readonly tracks: number;
  readonly repetitions: number;
  readonly scrobbles: number;
  /** UNIX seconds of the first play start / last play end. */
  readonly start: number;
  readonly end: number;
  readonly spanSeconds: number;
  /** Selected tracks left out because Last.fm ignores plays of 30 s or less. */
  readonly skippedShort: number;
}

export interface PlaylistScrobblePlan extends ScrobblePlan {
  readonly stats: PlaylistPlanStats | null;
}

/**
 * Pure domain service: turns "these N playlist tracks, repeated R times" into a continuous,
 * non-overlapping listening timeline (each play lasts the track's real duration), and checks
 * every Last.fm timestamp rule before anything can be sent:
 *  - nothing in the future (ignoredMessage 4);
 *  - nothing older than 14 days, with a safety margin for the time the upload takes (code 3);
 *  - at most the daily scrobble cap in one run (code 5).
 */
@Injectable({ providedIn: 'root' })
export class PlaylistScrobblePlanner {
  private readonly scrobbleRules = inject(APP_CONFIG).scrobble;
  private readonly rules = inject(APP_CONFIG).spotify;
  private readonly newId = inject(ID_GENERATOR);

  plan(tracks: readonly PlaylistTrack[], options: PlaylistScrobbleOptions, now: Date): PlaylistScrobblePlan {
    const issues: PlanIssue[] = [];
    const invalid = (issue: PlanIssue): PlaylistScrobblePlan => ({ items: [], issues: [...issues, issue], valid: false, stats: null });

    if (tracks.length === 0) return invalid({ severity: 'error', code: 'empty-selection', message: 'Selecione ao menos uma música.' });
    if (tracks.length > this.rules.maxTracks) {
      return invalid({ severity: 'error', code: 'too-many-tracks', message: `Selecione no máximo ${this.rules.maxTracks} músicas.` });
    }
    const repetitions = Math.trunc(options.repetitions);
    if (!(repetitions >= 1 && repetitions <= this.rules.maxRepetitions)) {
      return invalid({ severity: 'error', code: 'repetitions', message: `As repetições devem estar entre 1 e ${this.rules.maxRepetitions}.` });
    }
    if (options.mode !== 'end-now' && !options.anchor) {
      return invalid({ severity: 'error', code: 'anchor', message: 'Informe a data e a hora.' });
    }

    const playable = tracks.filter((track) => Math.round(track.durationMs / 1000) >= MIN_TRACK_SECONDS);
    const skippedShort = tracks.length - playable.length;
    if (skippedShort > 0) {
      issues.push({
        severity: 'warning',
        code: 'short-tracks',
        message: `${skippedShort} música(s) com 30 segundos ou menos foram ignoradas: o Last.fm não aceita scrobbles delas.`,
      });
    }
    if (playable.length === 0)
      return invalid({ severity: 'error', code: 'empty-selection', message: 'Nenhuma música selecionada tem duração aceita pelo Last.fm.' });

    const total = playable.length * repetitions;
    if (total > this.scrobbleRules.dailyScrobbleLimit) {
      return invalid({
        severity: 'error',
        code: 'daily-limit',
        message: `${total} scrobbles excedem o limite diário do Last.fm (~${this.scrobbleRules.dailyScrobbleLimit}). Reduza as músicas ou as repetições.`,
      });
    }

    const gap = Math.max(0, Math.trunc(options.gapSeconds));
    const sequence = Array.from({ length: repetitions }, () => playable).flat();
    const durations = sequence.map((track) => Math.round(track.durationMs / 1000));
    const spanSeconds = durations.reduce((sum, duration) => sum + duration, 0) + gap * (sequence.length - 1);

    const nowUnix = toUnixSeconds(now);
    const start =
      options.mode === 'start-at' ? toUnixSeconds(options.anchor!) : (options.mode === 'end-at' ? toUnixSeconds(options.anchor!) : nowUnix) - spanSeconds;

    const timestamps: number[] = [];
    let cursor = start;
    for (const duration of durations) {
      timestamps.push(cursor);
      cursor += duration + gap;
    }
    const end = start + spanSeconds;
    const lastStart = timestamps[timestamps.length - 1] ?? start;

    if (lastStart > nowUnix) {
      issues.push({
        severity: 'error',
        code: 'future',
        message: `O último scrobble começaria em ${fmt(lastStart)}, no futuro. Escolha um horário anterior ou reduza as repetições.`,
      });
    }
    const oldestAllowed = nowUnix - this.scrobbleRules.maxPastDays * DAY_SECONDS + this.rules.pastSafetyMarginMinutes * 60;
    if (start < oldestAllowed) {
      issues.push({
        severity: 'error',
        code: 'too-old',
        message:
          `O primeiro scrobble ficaria em ${fmt(start)}. O Last.fm ignora scrobbles com mais de ${this.scrobbleRules.maxPastDays} dias; ` +
          'escolha um horário mais recente ou reduza as repetições.',
      });
    }

    const valid = !issues.some((issue) => issue.severity === 'error');
    const items: ScrobbleItem[] = valid
      ? sequence.map((track, index) => ({
          id: this.newId(),
          artist: primaryArtist(track),
          track: track.name,
          album: track.album,
          albumArtist: track.albumArtist,
          timestamp: timestamps[index]!,
          durationSeconds: durations[index]!,
          status: 'pending',
          message: null,
          corrected: false,
        }))
      : [];

    return { items, issues, valid, stats: { tracks: playable.length, repetitions, scrobbles: total, start, end, spanSeconds, skippedShort } };
  }
}
