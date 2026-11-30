type Fields = Record<string, unknown>;

export interface Logger {
  info: (message: string, fields?: Fields) => void;
  warn: (message: string, fields?: Fields) => void;
  error: (message: string, fields?: Fields) => void;
}

/** Hides userinfo, query strings and fragments, which can carry credentials. */
export function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.username !== '' || url.password !== '') {
      url.username = '***';
      url.password = '';
    }
    if (url.search !== '') {
      url.search = '?***';
    }
    url.hash = '';
    return url.toString();
  } catch {
    return '***';
  }
}

/** One JSON line per entry on stderr. */
export function jsonLogger(): Logger {
  const at = (level: string) => (message: string, fields: Fields = {}) => {
    process.stderr.write(`${JSON.stringify({ time: new Date().toISOString(), level, message, ...fields })}\n`);
  };
  return { info: at('info'), warn: at('warn'), error: at('error') };
}
