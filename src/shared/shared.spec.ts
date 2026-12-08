import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideTestDefaults } from '@testing/test-providers';
import { firstValueFrom, of } from 'rxjs';
import { DurationPipe } from './pipes/duration.pipe';
import { ConfirmDialogComponent, ConfirmService } from './ui/confirm-dialog/confirm-dialog.component';
import { EmptyStateComponent } from './ui/empty-state/empty-state.component';
import { StatusBadgeComponent } from './ui/status-badge/status-badge.component';
import { chunk } from './utils/array.utils';
import {
  combineDateAndTime,
  floorToMinutes,
  formatDuration,
  fromUnixSeconds,
  isValidDate,
  minuteAfter,
  parseDuration,
  toUnixSeconds,
} from './utils/time.utils';

describe('shared', () => {
  describe('utils', () => {
    it('chunks arrays', () => {
      expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
      expect(chunk([], 50)).toEqual([]);
      expect(() => chunk([1], 0)).toThrow(RangeError);
    });

    it('suggests the minute after a play ended', () => {
      const end = toUnixSeconds(new Date(2025, 0, 10, 1, 33, 0));
      expect(minuteAfter(end)).toEqual(new Date(2025, 0, 10, 1, 34, 0));
      expect(minuteAfter(end + 20)).toEqual(new Date(2025, 0, 10, 1, 34, 0));
      expect(minuteAfter(end + 59)).toEqual(new Date(2025, 0, 10, 1, 34, 0));
    });

    it('tells real dates from invalid ones', () => {
      expect(isValidDate(new Date(2025, 0, 1))).toBe(true);
      expect(isValidDate(new Date(Number.NaN))).toBe(false);
      expect(isValidDate(null)).toBe(false);
      expect(isValidDate('2025-01-01')).toBe(false);
    });

    it('formats and parses durations', () => {
      expect(formatDuration(388)).toBe('6:28');
      expect(formatDuration(3725)).toBe('1:02:05');
      expect(formatDuration(-5)).toBe('0:00');
      expect(parseDuration('388')).toBe(388);
      expect(parseDuration(' 6:28 ')).toBe(388);
      expect(parseDuration('1:02:05')).toBe(3725);
      expect(parseDuration('6:75')).toBeNull();
      expect(parseDuration('1:75:00')).toBeNull();
      expect(parseDuration('abc')).toBeNull();
    });

    it('handles dates and UNIX timestamps', () => {
      const merged = combineDateAndTime(new Date(2025, 0, 1, 3, 4), new Date(1999, 5, 5, 20, 15, 30));
      expect(merged).toEqual(new Date(2025, 0, 1, 20, 15, 0, 0));
      expect(toUnixSeconds(new Date(1_700_000_000_999))).toBe(1_700_000_000);
      expect(fromUnixSeconds(1_700_000_000).getTime()).toBe(1_700_000_000_000);
      expect(floorToMinutes(new Date(2025, 0, 1, 10, 17, 45), 5)).toEqual(new Date(2025, 0, 1, 10, 15, 0, 0));
    });

    it('formats durations in templates', () => {
      const pipe = new DurationPipe();
      expect(pipe.transform(388)).toBe('6:28');
      expect(pipe.transform(null)).toBe('—');
      expect(pipe.transform(Number.NaN)).toBe('—');
    });
  });

  describe('components', () => {
    beforeEach(() => TestBed.configureTestingModule({ providers: provideTestDefaults() }));

    it('StatusBadge shows label and status attribute', () => {
      const fixture = TestBed.createComponent(StatusBadgeComponent);
      fixture.componentRef.setInput('status', 'sending');
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Enviando');
      expect(fixture.nativeElement.getAttribute('data-status')).toBe('sending');
      expect(fixture.nativeElement.querySelector('.vs-spin')).toBeTruthy();
    });

    it('EmptyState renders title and optional description', () => {
      const fixture = TestBed.createComponent(EmptyStateComponent);
      fixture.componentRef.setInput('title', 'Nada aqui');
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.description')).toBeNull();
      fixture.componentRef.setInput('description', 'Detalhes');
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Detalhes');
    });

    it('ConfirmService resolves the dialog choice', async () => {
      const dialog = TestBed.inject(MatDialog);
      const open = jest
        .spyOn(dialog, 'open')
        .mockReturnValueOnce({ afterClosed: () => of(true) } as ReturnType<MatDialog['open']>)
        .mockReturnValueOnce({ afterClosed: () => of(undefined) } as ReturnType<MatDialog['open']>);
      const service = TestBed.inject(ConfirmService);
      expect(await firstValueFrom(service.confirm({ title: 't', message: 'm' }))).toBe(true);
      expect(await firstValueFrom(service.confirm({ title: 't', message: 'm' }))).toBe(false);
      expect(open.mock.calls[0]?.[0]).toBe(ConfirmDialogComponent);
    });

    it('ConfirmDialog renders its data', async () => {
      const dialog = TestBed.inject(MatDialog);
      const ref = dialog.open(ConfirmDialogComponent, { data: { title: 'Apagar?', message: 'Tem certeza?', confirmLabel: 'Apagar', destructive: true } });
      await new Promise((r) => setTimeout(r));
      const overlay = document.querySelector('vs-confirm-dialog')!;
      expect(overlay.textContent).toContain('Tem certeza?');
      expect(overlay.querySelector('.vs-danger')?.textContent).toContain('Apagar');
      ref.close();
    });
  });
});
