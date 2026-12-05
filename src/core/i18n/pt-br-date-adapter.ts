import { Injectable } from '@angular/core';
import { NativeDateAdapter } from '@angular/material/core';

const BR_DATE = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/;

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
}
