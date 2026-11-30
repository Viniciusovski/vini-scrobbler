import { Injectable, InjectionToken, inject } from '@angular/core';
import { environment } from '@env/environment';
import { LOG_LEVEL_WEIGHT, type LogLevel } from './log-level';

export interface LogEntry {
  readonly level: Exclude<LogLevel, 'silent'>;
  readonly message: string;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly timestamp: string;
}

/** Where log entries go. Swap for a remote sink (Sentry, OpenTelemetry...) without touching callers. */
export interface LogSink {
  write(entry: LogEntry): void;
}

export const LOG_LEVEL = new InjectionToken<LogLevel>('LOG_LEVEL', {
  providedIn: 'root',
  factory: () => environment.logLevel,
});

export const LOG_SINKS = new InjectionToken<readonly LogSink[]>('LOG_SINKS', {
  providedIn: 'root',
  factory: () => [new ConsoleLogSink()],
});

export class ConsoleLogSink implements LogSink {
  write({ level, message, context }: LogEntry): void {
    const line = `[vini_scrobbler] ${message}`;
    const args: unknown[] = context ? [line, context] : [line];
    // eslint-disable-next-line no-console
    console[level](...args);
  }
}

const SENSITIVE_KEY = /^(token|secret|password|sk|session_?key|api_?key|api_?sig|authorization|cookie)$/i;

@Injectable({ providedIn: 'root' })
export class Logger {
  private readonly minWeight = LOG_LEVEL_WEIGHT[inject(LOG_LEVEL)];
  private readonly sinks = inject(LOG_SINKS);

  debug(message: string, context?: Record<string, unknown>): void {
    this.log('debug', message, context);
  }

  info(message: string, context?: Record<string, unknown>): void {
    this.log('info', message, context);
  }

  warn(message: string, context?: Record<string, unknown>): void {
    this.log('warn', message, context);
  }

  error(message: string, context?: Record<string, unknown>): void {
    this.log('error', message, context);
  }

  private log(level: LogEntry['level'], message: string, context?: Record<string, unknown>): void {
    if (LOG_LEVEL_WEIGHT[level] < this.minWeight) return;
    const entry: LogEntry = {
      level,
      message,
      timestamp: new Date().toISOString(),
      ...(context ? { context: redact(context) } : {}),
    };
    for (const sink of this.sinks) sink.write(entry);
  }
}

function redact(context: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(context).map(([key, value]) => [key, SENSITIVE_KEY.test(key) ? '[redacted]' : value]));
}
