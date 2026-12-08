/** Merges the calendar day of `date` with the hours/minutes of `time` (local time zone). */
export function combineDateAndTime(date: Date, time: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes(), 0, 0);
}

/** UNIX timestamp in whole seconds (UTC), as required by Last.fm. */
export function toUnixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

export function fromUnixSeconds(seconds: number): Date {
  return new Date(seconds * 1000);
}

/** 388 → "6:28", 3725 → "1:02:05". */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`;
}

/** Accepts "388", "6:28" or "1:02:05"; returns seconds or null when invalid. */
export function parseDuration(value: string): number | null {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const [, h, m, s] = match;
  if (Number(s) > 59 || (h !== undefined && Number(m) > 59)) return null;
  return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s);
}

/** Rounds down to the previous multiple of `stepMinutes`. */
export function floorToMinutes(date: Date, stepMinutes: number): Date {
  const result = new Date(date);
  result.setSeconds(0, 0);
  result.setMinutes(Math.floor(result.getMinutes() / stepMinutes) * stepMinutes);
  return result;
}

/** A real, valid Date (date/time pickers keep invalid Dates while the user is typing). */
export function isValidDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

/**
 * Suggested start for the next manual scrobble: the minute after the previous play ended
 * (a play ending at 01:33:20 suggests 01:34).
 */
export function minuteAfter(endUnixSeconds: number): Date {
  return new Date((Math.floor(endUnixSeconds / 60) + 1) * 60 * 1000);
}
