import { provideZonelessChangeDetection, type EnvironmentProviders, type Provider } from '@angular/core';
import { CLOCK, ID_GENERATOR, PAGE_NAVIGATOR, type PageNavigator } from '@core/browser/browser.tokens';
import { APP_CONFIG, DEFAULT_APP_CONFIG, type AppConfig } from '@core/config/app-config';
import { LOG_LEVEL } from '@core/logging/logger.service';
import { BROWSER_STORAGE, MemoryStore } from '@core/storage/storage.service';

/** Fixed "now" used across tests: 2025-01-10 12:00 local time. */
export const TEST_NOW = new Date(2025, 0, 10, 12, 0, 0);

export const TEST_CONFIG: AppConfig = {
  ...DEFAULT_APP_CONFIG,
  apiBaseUrl: '/api',
  scrobble: { ...DEFAULT_APP_CONFIG.scrobble, delayBetweenBatchesMs: 0, maxBatchSize: 50, batchRetryBaseDelayMs: 1, batchRetryMaxDelayMs: 5 },
  http: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 },
  history: { maxEntries: 5, maxItemsPerEntry: 250, pageSize: 50 },
};

export class FakeNavigator implements PageNavigator {
  readonly visited: string[] = [];
  assign(url: string): void {
    this.visited.push(url);
  }
}

export interface TestDefaultsOptions {
  readonly now?: Date;
  readonly config?: AppConfig;
  readonly storage?: MemoryStore;
  readonly navigator?: FakeNavigator;
}

/** Deterministic, side-effect-free defaults for every TestBed. */
export function provideTestDefaults(options: TestDefaultsOptions = {}): (Provider | EnvironmentProviders)[] {
  let id = 0;
  return [
    provideZonelessChangeDetection(),
    { provide: LOG_LEVEL, useValue: 'silent' },
    { provide: APP_CONFIG, useValue: options.config ?? TEST_CONFIG },
    { provide: CLOCK, useValue: () => new Date((options.now ?? TEST_NOW).getTime()) },
    { provide: ID_GENERATOR, useValue: () => `id-${++id}` },
    { provide: BROWSER_STORAGE, useValue: options.storage ?? new MemoryStore() },
    { provide: PAGE_NAVIGATOR, useValue: options.navigator ?? new FakeNavigator() },
  ];
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
