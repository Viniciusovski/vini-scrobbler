export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Keys whose values must never reach the logs. */
const REDACTED_KEYS = /^(sk|token|api_sig|api_key|key|secret|password|cookie|authorization|access_?token|refresh_?token|client_?secret)$/i;

export interface Logger {
  debug(event: string, data?: Record<string, unknown>): void;
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export function redact(data: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!data) return undefined;
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, REDACTED_KEYS.test(key) ? '[redacted]' : value]));
}

/** Structured JSON-lines logger with secret redaction. */
export function createLogger(minLevel: LogLevel, sink: (line: string) => void = (line) => process.stdout.write(line + '\n')): Logger {
  const log = (level: LogLevel, event: string, data?: Record<string, unknown>): void => {
    if (ORDER[level] < ORDER[minLevel]) return;
    sink(JSON.stringify({ time: new Date().toISOString(), level, event, ...redact(data) }));
  };
  return {
    debug: (event, data) => log('debug', event, data),
    info: (event, data) => log('info', event, data),
    warn: (event, data) => log('warn', event, data),
    error: (event, data) => log('error', event, data),
  };
}
