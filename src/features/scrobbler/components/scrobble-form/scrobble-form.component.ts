import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors, type ValidatorFn } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import type { MatOptionSelectionChange } from '@angular/material/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTimepickerModule } from '@angular/material/timepicker';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CLOCK } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { DurationPipe } from '@shared/pipes/duration.pipe';
import { combineDateAndTime, floorToMinutes, formatDuration, isValidDate, parseDuration } from '@shared/utils/time.utils';
import { combineLatest, debounceTime, distinctUntilChanged, filter, map, of, startWith, switchMap } from 'rxjs';
import { TrackLookupService } from '../../application/track-lookup.service';
import { MIN_TRACK_SECONDS } from '../../domain/scrobble-planner';
import {
  CATALOG_LABELS,
  type DistributionMode,
  type ScrobblePlanRequest,
  type TrackDraft,
  type TrackMetadata,
  type TrackSuggestion,
} from '../../domain/scrobble.models';

const MAX_TRACK_SECONDS = 2 * 60 * 60;

export const durationValidator: ValidatorFn = (control: AbstractControl<string>): ValidationErrors | null => {
  const seconds = parseDuration(control.value ?? '');
  if (seconds === null) return { durationFormat: true };
  if (seconds < MIN_TRACK_SECONDS) return { durationMin: { min: MIN_TRACK_SECONDS } };
  if (seconds > MAX_TRACK_SECONDS) return { durationMax: { max: MAX_TRACK_SECONDS } };
  return null;
};

const integerValidator: ValidatorFn = (control) => (Number.isInteger(Number(control.value)) ? null : { integer: true });

@Component({
  selector: 'vs-scrobble-form',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTimepickerModule,
    MatTooltipModule,
    DatePipe,
    DurationPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './scrobble-form.component.html',
  styleUrl: './scrobble-form.component.scss',
})
export class ScrobbleFormComponent {
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly lookup = inject(TrackLookupService);
  private readonly clock = inject(CLOCK);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly rules = inject(APP_CONFIG).scrobble;

  /** Locks the form while a submission is running. */
  readonly disabled = input(false);
  /** Emits a fully validated request when the user clicks "Adicionar Scrobbles". */
  readonly queued = output<ScrobblePlanRequest>();

  protected readonly today = this.clock();
  /** Default start: one hour ago. Date and time come from the same instant so midnight cannot split them. */
  private readonly defaultAnchor = floorToMinutes(new Date(this.today.getTime() - 60 * 60 * 1000), 5);

  protected readonly form = this.fb.group({
    artist: ['', [Validators.required, Validators.maxLength(512)]],
    track: ['', [Validators.required, Validators.maxLength(512)]],
    album: ['', [Validators.maxLength(512)]],
    date: this.fb.control<Date | null>(this.defaultAnchor, Validators.required),
    time: this.fb.control<Date | null>(this.defaultAnchor, Validators.required),
    quantity: [5, [Validators.required, Validators.min(1), Validators.max(this.rules.maxQuantityPerTrack), integerValidator]],
    duration: [formatDuration(this.rules.defaultTrackDurationSeconds), [Validators.required, durationValidator]],
    gapSeconds: [0, [Validators.required, Validators.min(0), Validators.max(3600), integerValidator]],
    mode: this.fb.control<DistributionMode>('forward'),
  });

  /** Metadata found on Last.fm for the current artist + track. */
  protected readonly metadata = signal<TrackMetadata | null>(null);
  protected readonly catalogLabels = CATALOG_LABELS;
  protected readonly lookingUp = signal(false);
  private durationEditedByUser = false;
  private albumAutofilled = false;

  protected readonly suggestions = toSignal(
    this.form.controls.track.valueChanges.pipe(
      debounceTime(300),
      map((value) => value.trim()),
      distinctUntilChanged(),
      switchMap((query) => (query.length >= 2 ? this.lookup.search(query) : of([] as TrackSuggestion[]))),
    ),
    { initialValue: [] as TrackSuggestion[] },
  );

  private readonly value = toSignal(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), { initialValue: this.form.getRawValue() });

  /** Human summary of the time window the plan will occupy. */
  protected readonly windowSummary = computed(() => {
    const { date, time, quantity, duration, gapSeconds, mode } = this.value();
    const seconds = parseDuration(duration);
    if (!isValidDate(date) || !isValidDate(time) || seconds === null || !(quantity >= 1)) return null;
    const anchor = combineDateAndTime(date, time).getTime();
    const span = quantity * (Math.max(seconds, MIN_TRACK_SECONDS) + Math.max(0, gapSeconds)) * 1000;
    const start = mode === 'forward' ? anchor : anchor - span;
    return { start: new Date(start), end: new Date(start + span), quantity, span: span / 1000 };
  });

  constructor() {
    effect(() => (this.disabled() ? this.form.disable({ emitEvent: false }) : this.form.enable({ emitEvent: false })));
    this.autofillFromLastFm();
  }

  /** Picking a suggestion fills the artist too (the option value itself is the track name). */
  protected onSuggestionPicked(suggestion: TrackSuggestion, event: MatOptionSelectionChange<string>): void {
    if (!event.isUserInput || !event.source.selected) return;
    this.durationEditedByUser = false;
    this.form.controls.artist.setValue(suggestion.artist);
  }

  protected onDurationInput(): void {
    this.durationEditedByUser = true;
  }

  protected setNow(): void {
    const now = this.clock();
    this.form.patchValue({ date: now, time: now, mode: 'backward' });
  }

  /**
   * Pre-fills date and time with a suggested start (e.g. right after the last queued play).
   * Lives only in this form instance: leaving the page brings back the default time.
   */
  suggestStart(start: Date): void {
    this.form.patchValue({ date: start, time: start, mode: 'forward' });
  }

  /**
   * "Copiar para o editor": fills artist/track/album from an existing scrobble. Duration and album
   * art are then looked up again like when the user types, and the quantity field gets focus.
   */
  prefill(draft: TrackDraft): void {
    if (this.disabled()) return;
    this.durationEditedByUser = false;
    this.albumAutofilled = !draft.album;
    this.form.patchValue({ artist: draft.artist, track: draft.track, album: draft.album ?? '' });
    this.form.controls.artist.markAsDirty();
    this.form.controls.track.markAsDirty();
    this.host.nativeElement.querySelector<HTMLInputElement>('input[formControlName="quantity"]')?.focus();
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue();
    const durationSeconds = parseDuration(value.duration);
    if (!isValidDate(value.date) || !isValidDate(value.time) || durationSeconds === null) return;

    this.queued.emit({
      artist: value.artist.trim(),
      track: value.track.trim(),
      album: value.album.trim() || null,
      albumArtist: this.metadata()?.albumArtist ?? null,
      anchor: combineDateAndTime(value.date, value.time),
      quantity: Number(value.quantity),
      durationSeconds,
      gapSeconds: Number(value.gapSeconds),
      mode: value.mode,
    });
  }

  protected errorFor(control: 'artist' | 'track' | 'quantity' | 'duration' | 'gapSeconds' | 'date' | 'time'): string | null {
    const errors = this.form.controls[control].errors;
    if (!errors) return null;
    if (errors['required']) return 'Campo obrigatório';
    if (errors['maxlength']) return 'Texto muito longo';
    if (errors['min']) return `Mínimo ${errors['min'].min}`;
    if (errors['max']) return `Máximo ${errors['max'].max}`;
    if (errors['integer']) return 'Use um número inteiro';
    if (errors['durationFormat']) return 'Use m:ss (ex.: 6:28) ou segundos';
    if (errors['durationMin']) return 'O Last.fm só aceita faixas com mais de 30s';
    if (errors['durationMax']) return 'Duração máxima de 2h';
    if (errors['matDatepickerParse'] || errors['matTimepickerParse']) return 'Valor inválido';
    return 'Valor inválido';
  }

  /** When artist + track settle, fetch duration and album from Last.fm (track.getInfo). */
  private autofillFromLastFm(): void {
    const { artist, track } = this.form.controls;
    combineLatest([artist.valueChanges.pipe(startWith(artist.value)), track.valueChanges.pipe(startWith(track.value))])
      .pipe(
        debounceTime(600),
        map(([a, t]) => [a.trim(), t.trim()] as const),
        filter(([a, t]) => a.length > 0 && t.length > 0),
        distinctUntilChanged((x, y) => x[0].toLowerCase() === y[0].toLowerCase() && x[1].toLowerCase() === y[1].toLowerCase()),
        switchMap(([a, t]) => {
          this.lookingUp.set(true);
          return this.lookup.getTrackInfo(a, t);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((info) => {
        this.lookingUp.set(false);
        this.metadata.set(info);
        if (!info) return;
        if (info.durationSeconds && !this.durationEditedByUser) {
          this.form.controls.duration.setValue(formatDuration(Math.max(info.durationSeconds, MIN_TRACK_SECONDS)));
        }
        if (info.album && (this.form.controls.album.value.trim() === '' || this.albumAutofilled)) {
          this.form.controls.album.setValue(info.album);
          this.albumAutofilled = true;
        }
      });
    this.form.controls.album.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => {
      if (value !== this.metadata()?.album) this.albumAutofilled = false;
    });
  }
}
