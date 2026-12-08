import { Injectable } from '@angular/core';
import { NativeDateAdapter } from '@angular/material/core';

const BR_DATE = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/;
/** Quick time entry: "8", "17", "800", "1735", "8h", "17h35", "17.35". */
const QUICK_TIME = /^\s*(\d{1,2})(?:[h.]?(\d{2})?h?)?\s*$/i;
const DIGITS_ONLY = /^\s*(\d{3,4})\s*$/;

/**
 * The native adapter relies on `Date.parse`, which reads "05/01/2025" as May 1st and turns partial
 * input such as "1" into 01/01/2001. This adapter only accepts complete dd/MM/yyyy dates (pt-BR):
 * anything else typed is invalid until the user finishes it, and impossible dates are rejected.
 */
@Injectable()
export class PtBrDateAdapter extends NativeDateAdapter {
  override parse(value: unknown, parseFormat?: unknown): Date | null {
    if (typeof value === 'string') {
      if (value.trim() === '') return null;
      const match = BR_DATE.exec(value);
      if (!match) return this.invalid();
      const [, d, m, y] = match.map(Number) as [number, number, number, number];
      const date = new Date(y, m - 1, d);
      return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : this.invalid();
    }
    return super.parse(value, parseFormat);
  }

  /**
   * Accepts the native formats ("17:35", "5:35 PM") plus quick entry without the colon:
   * "800" → 08:00, "1735" → 17:35, "8" → 08:00, "17h35" → 17:35.
   */
  override parseTime(userValue: unknown, parseFormat?: unknown): Date | null {
    if (typeof userValue === 'string') {
      const digits = DIGITS_ONLY.exec(userValue);
      if (digits) {
        const text = digits[1]!;
        return this.timeOrInvalid(Number(text.slice(0, -2)), Number(text.slice(-2)));
      }
      const quick = QUICK_TIME.exec(userValue);
      if (quick) return this.timeOrInvalid(Number(quick[1]), quick[2] === undefined ? 0 : Number(quick[2]));
    }
    return super.parseTime(userValue, parseFormat);
  }

  private timeOrInvalid(hours: number, minutes: number): Date {
    return hours <= 23 && minutes <= 59 ? this.setTime(this.today(), hours, minutes, 0) : this.invalid();
  }
}
