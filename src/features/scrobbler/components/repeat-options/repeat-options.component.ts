import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, output, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTimepickerModule } from '@angular/material/timepicker';
import { CLOCK } from '@core/browser/browser.tokens';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import { combineDateAndTime, floorToMinutes, isValidDate } from '@shared/utils/time.utils';
import type { TrackListPlan } from '../../domain/track-list-planner';
import type { TimingMode, TrackListOptions } from '../../domain/track-list.models';

/** Default anchor for the custom modes: one hour ago, rounded to 5 minutes. */
export function defaultAnchor(now: Date): Date {
  return floorToMinutes(new Date(now.getTime() - 60 * 60 * 1000), 5);
}

/** Step 4: repetitions and timeline anchor, with a live estimate. Emits option changes only. */
@Component({
  selector: 'vs-repeat-options',
  imports: [
    DatePipe,
    DecimalPipe,
    DurationPipe,
    ReactiveFormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTimepickerModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './repeat-options.component.html',
  styleUrl: './repeat-options.component.scss',
})
export class RepeatOptionsComponent {
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly today = inject(CLOCK)();

  readonly options = input.required<TrackListOptions>();
  readonly estimate = input.required<TrackListPlan>();
  readonly maxRepetitions = input.required<number>();
  readonly disabled = input(false);

  readonly changed = output<Partial<TrackListOptions>>();
  readonly preview = output<void>();

  private readonly defaultAnchor = defaultAnchor(this.today);

  protected readonly form = this.fb.group({
    repetitions: [1, [Validators.required, Validators.min(1)]],
    mode: this.fb.control<TimingMode>('end-now'),
    date: this.fb.control<Date | null>(this.defaultAnchor),
    time: this.fb.control<Date | null>(this.defaultAnchor),
    gapSeconds: [0, [Validators.required, Validators.min(0), Validators.max(3600)]],
  });

  constructor() {
    // Initial sync only. Afterwards the form is the source of truth: writing the emitted value back
    // on every change would overwrite what the user is typing (and wipe the date when the time
    // field is temporarily invalid).
    let synced = false;
    effect(() => {
      const { repetitions, mode, gapSeconds, anchor } = this.options();
      if (synced) return;
      synced = true;
      untracked(() =>
        this.form.patchValue({ repetitions, mode, gapSeconds, ...(isValidDate(anchor) ? { date: anchor, time: anchor } : {}) }, { emitEvent: false }),
      );
    });
    effect(() => {
      const max = this.maxRepetitions();
      this.form.controls.repetitions.setValidators([Validators.required, Validators.min(1), Validators.max(max)]);
      this.form.controls.repetitions.updateValueAndValidity({ emitEvent: false });
    });
    effect(() => (this.disabled() ? this.form.disable({ emitEvent: false }) : this.form.enable({ emitEvent: false })));

    this.form.valueChanges.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(() => this.emitChanges());
  }

  protected errorFor(control: 'repetitions' | 'gapSeconds'): string | null {
    const errors = this.form.controls[control].errors;
    if (!errors) return null;
    if (errors['required']) return 'Campo obrigatório';
    if (errors['min']) return `Mínimo ${errors['min'].min}`;
    if (errors['max']) return `Máximo ${errors['max'].max}`;
    return 'Valor inválido';
  }

  private emitChanges(): void {
    const value = this.form.getRawValue();
    const repetitions = Number(value.repetitions);
    const gapSeconds = Number(value.gapSeconds);
    this.changed.emit({
      repetitions: Number.isFinite(repetitions) ? Math.trunc(repetitions) : 0,
      gapSeconds: Number.isFinite(gapSeconds) && gapSeconds >= 0 ? Math.trunc(gapSeconds) : 0,
      mode: value.mode,
      // Partial or invalid input → no anchor (the plan then asks for a date and time).
      anchor: isValidDate(value.date) && isValidDate(value.time) ? combineDateAndTime(value.date, value.time) : null,
    });
  }
}
