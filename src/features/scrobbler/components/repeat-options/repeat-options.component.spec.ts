import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { DateAdapter, MAT_DATE_LOCALE, provideNativeDateAdapter } from '@angular/material/core';
import { PtBrDateAdapter } from '@core/i18n/pt-br-date-adapter';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { provideTestDefaults } from '@testing/test-providers';
import type { TrackListPlan } from '../../domain/track-list-planner';
import type { TrackListOptions } from '../../domain/track-list.models';
import { RepeatOptionsComponent } from './repeat-options.component';

/** Feeds every emitted change back into `options`, exactly like the facades do. */
@Component({
  imports: [RepeatOptionsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<vs-repeat-options [options]="options()" [estimate]="estimate" [maxRepetitions]="50" (changed)="apply($event)" />`,
})
class FacadeLikeHost {
  readonly options = signal<TrackListOptions>({ repetitions: 1, mode: 'end-now', anchor: new Date(2025, 0, 10, 11, 0), gapSeconds: 0 });
  readonly estimate: TrackListPlan = { items: [], issues: [], valid: true, stats: null };
  apply(changes: Partial<TrackListOptions>): void {
    this.options.update((options) => ({ ...options, ...changes }));
  }
}

describe('RepeatOptionsComponent (date and time entry)', () => {
  async function setup() {
    const view = await render(FacadeLikeHost, {
      providers: [
        ...provideTestDefaults(),
        provideNativeDateAdapter(),
        { provide: MAT_DATE_LOCALE, useValue: 'pt-BR' },
        { provide: DateAdapter, useClass: PtBrDateAdapter },
      ],
    });
    await userEvent.click(screen.getByRole('radio', { name: /Começando em/ }));
    const host = view.fixture.componentInstance;
    const date = screen.getByLabelText(/Data/) as HTMLInputElement;
    const time = screen.getByLabelText(/Hora/) as HTMLInputElement;
    return { view, host, date, time };
  }

  it('starts from the current options', async () => {
    const { date, time } = await setup();
    expect(date.value).not.toBe('');
    expect(time.value).toMatch(/11:00/);
  });

  it('keeps what the user types in the date field, character by character', async () => {
    const { date, host } = await setup();
    await userEvent.clear(date);
    await userEvent.type(date, '05/12/202');
    expect(date.value).toBe('05/12/202'); // partial input is not reformatted nor replaced
    expect(host.options().anchor).toBeNull();
    await userEvent.type(date, '6');
    expect(date.value).toBe('05/12/2026');
    const anchor = host.options().anchor!;
    expect([anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), anchor.getHours()]).toEqual([2026, 11, 5, 11]);
  });

  it('does not wipe the date while the time is temporarily invalid (reported bug)', async () => {
    const { date, time, host, view } = await setup();
    await userEvent.clear(time);
    await userEvent.type(time, 'xx');
    expect(host.options().anchor).toBeNull();

    await userEvent.clear(date);
    await userEvent.type(date, '05/12/2026');
    view.fixture.detectChanges();
    expect(date.value).toBe('05/12/2026');
    expect(host.options().anchor).toBeNull(); // still no valid time

    await userEvent.clear(time);
    await userEvent.type(time, '10:30');
    const anchor = host.options().anchor!;
    expect([anchor.getDate(), anchor.getMonth(), anchor.getHours(), anchor.getMinutes()]).toEqual([5, 11, 10, 30]);
    expect(date.value).toBe('05/12/2026');
  });
});
