import { Component, signal, ChangeDetectionStrategy } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideNativeDateAdapter } from '@angular/material/core';
import { By } from '@angular/platform-browser';
import { AppError } from '@core/errors/app-error';
import { FakeTrackCatalogRepository, makeItem } from '@testing/lastfm-api.mock';
import { TEST_NOW, provideTestDefaults, sleep } from '@testing/test-providers';
import type { SubmissionPhase, SubmissionProgress } from '../application/scrobbler.facade';
import type { ScrobbleItem, ScrobblePlanRequest } from '../domain/scrobble.models';
import { TrackCatalogRepository } from '../domain/scrobble.repository';
import { ScrobbleFormComponent, durationValidator } from './scrobble-form/scrobble-form.component';
import { ScrobblePreviewComponent } from './scrobble-preview/scrobble-preview.component';
import { SubmissionProgressComponent } from './submission-progress/submission-progress.component';
import { FormControl } from '@angular/forms';

function typeInto(fixture: ComponentFixture<unknown>, selector: string, value: string): void {
  const input = fixture.debugElement.query(By.css(selector)).nativeElement as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('blur'));
}

describe('ScrobbleFormComponent', () => {
  let fixture: ComponentFixture<ScrobbleFormComponent>;
  let catalog: FakeTrackCatalogRepository;
  let emitted: ScrobblePlanRequest[];

  beforeEach(async () => {
    catalog = new FakeTrackCatalogRepository();
    await TestBed.configureTestingModule({
      imports: [ScrobbleFormComponent],
      providers: [...provideTestDefaults(), provideNativeDateAdapter(), { provide: TrackCatalogRepository, useValue: catalog }],
    }).compileComponents();
    fixture = TestBed.createComponent(ScrobbleFormComponent);
    emitted = [];
    fixture.componentInstance.queued.subscribe((r) => emitted.push(r));
    fixture.detectChanges();
    await fixture.whenStable();
  });

  const submit = async () => {
    (fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
  };

  it('renders every field with an accessible label', () => {
    const labels = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('mat-label')).map((l) => l.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(['Música', 'Artista', 'Álbum', 'Data', 'Hora', 'Quantidade de scrobbles', 'Duração da faixa']));
  });

  it('does not emit and shows errors when required fields are missing', async () => {
    await submit();
    expect(emitted).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Campo obrigatório');
  });

  it('emits a complete request (artist, track, album, date, time, quantity)', async () => {
    typeInto(fixture, 'input[formcontrolname=artist]', 'Metallica');
    typeInto(fixture, 'input[formcontrolname=track]', 'Nothing Else Matters');
    typeInto(fixture, 'input[formcontrolname=album]', 'Metallica');
    typeInto(fixture, 'input[formcontrolname=quantity]', '5');
    typeInto(fixture, 'input[formcontrolname=duration]', '6:28');
    await submit();

    expect(emitted.length).toBe(1);
    const request = emitted[0]!;
    expect(request).toEqual(
      expect.objectContaining({
        artist: 'Metallica',
        track: 'Nothing Else Matters',
        album: 'Metallica',
        quantity: 5,
        durationSeconds: 388,
        mode: 'forward',
        gapSeconds: 0,
      }),
    );
    expect(request.anchor.getDate()).toBe(TEST_NOW.getDate());
    expect(request.anchor.getHours()).toBe(11);
  });

  it('auto-fills duration and album from Last.fm, without overriding manual edits', async () => {
    typeInto(fixture, 'input[formcontrolname=artist]', 'Metallica');
    typeInto(fixture, 'input[formcontrolname=track]', 'Nothing Else Matters');
    await sleep(700);
    fixture.detectChanges();
    const duration = fixture.nativeElement.querySelector('input[formcontrolname=duration]') as HTMLInputElement;
    const album = fixture.nativeElement.querySelector('input[formcontrolname=album]') as HTMLInputElement;
    expect(duration.value).toBe('6:28');
    expect(album.value).toBe('Metallica');
    expect(fixture.nativeElement.textContent).toContain('Encontrada no Last.fm');

    typeInto(fixture, 'input[formcontrolname=duration]', '4:00');
    typeInto(fixture, 'input[formcontrolname=album]', 'Custom');
    catalog.info = { ...catalog.info!, track: 'One', durationSeconds: 446, album: '...And Justice for All' };
    typeInto(fixture, 'input[formcontrolname=track]', 'One');
    await sleep(700);
    fixture.detectChanges();
    expect(duration.value).toBe('4:00');
    expect(album.value).toBe('Custom');
  });

  it('keeps user values when the track is unknown', async () => {
    catalog.info = null;
    typeInto(fixture, 'input[formcontrolname=artist]', 'Nobody');
    typeInto(fixture, 'input[formcontrolname=track]', 'Nothing');
    await sleep(700);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Encontrada no Last.fm');
  });

  it('shows a window summary and supports "Acabei de ouvir"', async () => {
    expect(fixture.nativeElement.querySelector('.summary')?.textContent).toContain('5');
    const nowButton = Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find((b) => b.textContent?.includes('Acabei de ouvir'))!;
    nowButton.click();
    typeInto(fixture, 'input[formcontrolname=artist]', 'A');
    typeInto(fixture, 'input[formcontrolname=track]', 'B');
    await submit();
    expect(emitted[0]!.mode).toBe('backward');
    expect(emitted[0]!.anchor.getHours()).toBe(12);
  });

  it('suggests tracks and fills the artist on selection', async () => {
    typeInto(fixture, 'input[formcontrolname=track]', 'nothing');
    (fixture.nativeElement.querySelector('input[formcontrolname=track]') as HTMLInputElement).dispatchEvent(new Event('focusin'));
    await sleep(400);
    fixture.detectChanges();
    await fixture.whenStable();
    const options = document.querySelectorAll<HTMLElement>('mat-option');
    expect(options.length).toBe(2);
    options[1]!.click();
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('input[formcontrolname=artist]') as HTMLInputElement).value).toBe('Apocalyptica');
  });

  it('disables itself while a submission runs', async () => {
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement.querySelector('input[formcontrolname=artist]') as HTMLInputElement).disabled).toBe(true);
    fixture.componentRef.setInput('disabled', false);
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('input[formcontrolname=artist]') as HTMLInputElement).disabled).toBe(false);
  });

  it('reports validation messages for numeric fields', async () => {
    typeInto(fixture, 'input[formcontrolname=quantity]', '0');
    typeInto(fixture, 'input[formcontrolname=gapSeconds]', '1.5');
    typeInto(fixture, 'input[formcontrolname=duration]', '0:10');
    await submit();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Mínimo 1');
    expect(text).toContain('Use um número inteiro');
    expect(text).toContain('mais de 30s');
  });

  it('survives lookup failures', async () => {
    catalog.failWith = new AppError('network', 'offline');
    typeInto(fixture, 'input[formcontrolname=artist]', 'X');
    typeInto(fixture, 'input[formcontrolname=track]', 'Y');
    await sleep(700);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Buscando');
  });

  it('validates durations', () => {
    const check = (v: string) => durationValidator(new FormControl(v));
    expect(check('6:28')).toBeNull();
    expect(check('abc')).toEqual({ durationFormat: true });
    expect(check('20')).toEqual({ durationMin: { min: 31 } });
    expect(check('3:00:00')).toEqual({ durationMax: { max: 7200 } });
  });
});

@Component({
  imports: [ScrobblePreviewComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `<vs-scrobble-preview [items]="items()" [locked]="locked()" (remove)="removed.push($event)" />`,
})
class PreviewHost {
  readonly items = signal<readonly ScrobbleItem[]>([]);
  readonly locked = signal(false);
  readonly removed: string[] = [];
}

describe('ScrobblePreviewComponent', () => {
  let fixture: ComponentFixture<PreviewHost>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [PreviewHost], providers: provideTestDefaults() }).compileComponents();
    fixture = TestBed.createComponent(PreviewHost);
    fixture.detectChanges();
  });

  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await sleep(50); // virtual scroll measures asynchronously
    fixture.detectChanges();
  };

  it('shows an empty state', () => {
    expect(fixture.nativeElement.textContent).toContain('A prévia está vazia');
  });

  it('lists items with time, status and message, and emits removals', async () => {
    fixture.componentInstance.items.set([
      makeItem({ id: 'a' }),
      makeItem({ id: 'b', status: 'failed', message: 'Timeout', timestamp: 1_736_500_400 }),
      makeItem({ id: 'c', status: 'sending', album: null }),
    ]);
    await render();
    const rows = fixture.nativeElement.querySelectorAll('li.row');
    expect(rows.length).toBe(3);
    expect(rows[1].textContent).toContain('Timeout');
    expect(rows[1].textContent).toContain('Falhou');

    const removeButtons = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button.remove');
    expect(removeButtons[2]!.disabled).toBe(true); // sending
    expect(removeButtons[0]!.getAttribute('aria-label')).toContain('Remover scrobble 1');
    removeButtons[0]!.click();
    expect(fixture.componentInstance.removed).toEqual(['a']);
  });

  it('locks removal during submission', async () => {
    fixture.componentInstance.items.set([makeItem()]);
    fixture.componentInstance.locked.set(true);
    await render();
    expect((fixture.nativeElement.querySelector('button.remove') as HTMLButtonElement).disabled).toBe(true);
  });
});

@Component({
  imports: [SubmissionProgressComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `<vs-submission-progress [progress]="progress()" [phase]="phase()" [haltReason]="halt()" (cancel)="cancelled = true" />`,
})
class ProgressHost {
  readonly progress = signal<SubmissionProgress>({ total: 10, processed: 4, accepted: 3, ignored: 1, failed: 0, percent: 40 });
  readonly phase = signal<SubmissionPhase>('submitting');
  readonly halt = signal<string | null>(null);
  cancelled = false;
}

describe('SubmissionProgressComponent', () => {
  let fixture: ComponentFixture<ProgressHost>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ProgressHost], providers: provideTestDefaults() }).compileComponents();
    fixture = TestBed.createComponent(ProgressHost);
    fixture.detectChanges();
  });

  it('announces progress and lets the user cancel', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Enviando 4 de 10');
    expect(text).toContain('6 restantes');
    expect(fixture.nativeElement.querySelector('[role=status]')).toBeTruthy();
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    expect(fixture.componentInstance.cancelled).toBe(true);
  });

  it('shows the final summary and halt reason', () => {
    fixture.componentInstance.phase.set('finished');
    fixture.componentInstance.progress.set({ total: 10, processed: 10, accepted: 10, ignored: 0, failed: 0, percent: 100 });
    fixture.componentInstance.halt.set('Limite diário');
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Envio concluído: 10 de 10 aceitos');
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('Limite diário');
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });
});

describe('ScrobbleFormComponent defaults around midnight', () => {
  it('uses one coherent instant for the default date and time (never in the future)', async () => {
    await TestBed.configureTestingModule({
      imports: [ScrobbleFormComponent],
      providers: [
        ...provideTestDefaults({ now: new Date(2025, 0, 10, 0, 20) }),
        provideNativeDateAdapter(),
        { provide: TrackCatalogRepository, useValue: new FakeTrackCatalogRepository() },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ScrobbleFormComponent);
    const emitted: ScrobblePlanRequest[] = [];
    fixture.componentInstance.queued.subscribe((r) => emitted.push(r));
    fixture.detectChanges();
    typeInto(fixture, 'input[formcontrolname=artist]', 'A');
    typeInto(fixture, 'input[formcontrolname=track]', 'B');
    (fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement).click();
    expect(emitted[0]!.anchor).toEqual(new Date(2025, 0, 9, 23, 20));
  });
});
