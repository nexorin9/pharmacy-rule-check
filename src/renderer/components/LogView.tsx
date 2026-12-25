export interface LogViewProps {
  lines: string[];
  /** 已知凭据明文，渲染前一律替换为 [REDACTED] */
  secrets?: string[];
}

const SENSITIVE_KEY = /token|secret|password|apikey|api_key|prompt$/i;
const REDACTED = '[REDACTED]';

function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) ? REDACTED : redactValue(item),
      ]),
    );
  }
  return value;
}

function redactPlainText(text: string, secrets: string[]): string {
  let result = text.replace(/("(?:token|api_key|apiKey|secret|password)"\s*:\s*)"[^"]*"/gi, `$1"${REDACTED}"`);
  for (const secret of secrets) {
    if (secret) result = result.split(secret).join(REDACTED);
  }
  return result;
}

export function LogView({ lines, secrets = [] }: LogViewProps) {
  const rendered = lines.map((line) => {
    try {
      const parsed: unknown = JSON.parse(line);
      return JSON.stringify(redactValue(parsed));
    } catch {
      return redactPlainText(line, secrets);
    }
  });

  return (
    <section className="log-view" data-testid="log-view" aria-label="运行日志">
      <pre className="log-pre scroll-area">
        {rendered.map((text, index) => (
          <span className="log-line" key={index}>
            {text}
          </span>
        ))}
      </pre>
    </section>
  );
}

export default LogView;
