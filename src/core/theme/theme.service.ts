import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject, signal } from '@angular/core';
import { StorageService } from '@core/storage/storage.service';

export type ThemeMode = 'dark' | 'light';

const STORAGE_KEY = 'theme';
const isThemeMode = (value: unknown): value is ThemeMode => value === 'dark' || value === 'light';

/** Dark by default (RNF03); the user's choice is remembered. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly storage = inject(StorageService);

  readonly mode = signal<ThemeMode>(this.storage.read(STORAGE_KEY, 1, isThemeMode) ?? 'dark');

  constructor() {
    effect(() => {
      const mode = this.mode();
      this.document.documentElement.classList.toggle('vs-light', mode === 'light');
      this.storage.write(STORAGE_KEY, 1, mode);
    });
  }

  toggle(): void {
    this.mode.update((mode) => (mode === 'dark' ? 'light' : 'dark'));
  }
}
