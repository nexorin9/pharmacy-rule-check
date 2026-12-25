import { canonicalJson } from './hash.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];

export interface LoggerOptions {
  runId?: string;
  level?: LogLevel;
  sink?: (line: string) => void;
  secrets?: string[];
}

export interface LogRecord {
  at: string;
  level: LogLevel;
  run_id: string;
  event: string;
  [key: string]: unknown;
}

const SENSITIVE_KEYS = /token|secret|password|apikey|api_key|prompt$/i;

/** 结构化 JSON 行日志。任何敏感键或已知凭据值都会替换为 [REDACTED]。 */
export function createLogger(options: LoggerOptions = {}) {
  const min = LEVELS.indexOf(options.level ?? 'info');
  const secrets = (options.secrets ?? [process.env.PHARMACY_API_TOKEN, process.env.MODEL_API_KEY]).filter(Boolean) as string[];
  const sink = options.sink ?? ((line: string) => process.stdout.write(`${line}\n`));

  function sanitize(value: unknown, key = ''): unknown {
    if (typeof value === 'string') {
      return secrets.some((s) => value.includes(s)) ? '[REDACTED]' : value;
    }
    if (Array.isArray(value)) return value.map((v) => sanitize(v));
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [
          k,
          SENSITIVE_KEYS.test(k) ? '[REDACTED]' : sanitize(v, k),
        ]),
      );
    }
    return value;
  }

  function write(level: LogLevel, event: string, fields: Record<string, unknown> = {}): LogRecord {
    const record = sanitize({
      at: new Date().toISOString(),
      level,
      run_id: options.runId ?? 'local',
      event,
      ...fields,
    }) as LogRecord;
    if (LEVELS.indexOf(level) >= min) sink(canonicalJson(record));
    return record;
  }

  return {
    debug: (event: string, fields?: Record<string, unknown>) => write('debug', event, fields),
    info: (event: string, fields?: Record<string, unknown>) => write('info', event, fields),
    warn: (event: string, fields?: Record<string, unknown>) => write('warn', event, fields),
    error: (event: string, fields?: Record<string, unknown>) => write('error', event, fields),
    records: () => sink,
  };
}

export type Logger = ReturnType<typeof createLogger>;
