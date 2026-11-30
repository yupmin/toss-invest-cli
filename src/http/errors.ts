export const NETWORK_ERROR = 'network-error';

const MAX_BODY_IN_MESSAGE = 200;

/**
 * A failed Toss Invest API call. `status` is absent when no HTTP response
 * arrived (code `network-error`).
 */
export class TossApiError extends Error {
  override readonly name = 'TossApiError';
  readonly code: string;
  readonly status?: number;
  readonly requestId?: string;

  constructor(
    message: string,
    details: { code: string; status?: number; requestId?: string | undefined },
  ) {
    super(message);
    this.code = details.code;
    if (details.status !== undefined) {
      this.status = details.status;
    }
    if (details.requestId !== undefined) {
      this.requestId = details.requestId;
    }
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Parses an error body in either shape the API uses:
 * `{ error: { requestId, code, message } }` for regular APIs, and
 * `{ error, error_description }` for the OAuth2 token endpoint.
 */
export function parseErrorResponse(
  status: number,
  body: string,
  headerRequestId?: string,
): TossApiError {
  const parsed = record(parseJson(body));
  const envelope = record(parsed?.error);
  if (envelope) {
    const code = str(envelope.code) ?? `http-${String(status)}`;
    return new TossApiError(str(envelope.message) ?? code, {
      code,
      status,
      requestId: str(envelope.requestId) ?? headerRequestId,
    });
  }
  const oauthCode = str(parsed?.error);
  if (oauthCode !== undefined) {
    return new TossApiError(str(parsed?.error_description) ?? oauthCode, {
      code: oauthCode,
      status,
      requestId: headerRequestId,
    });
  }
  const text = body.trim().slice(0, MAX_BODY_IN_MESSAGE);
  return new TossApiError(text === '' ? `HTTP ${String(status)}` : text, {
    code: `http-${String(status)}`,
    status,
    requestId: headerRequestId,
  });
}

export function networkError(error: Error): TossApiError {
  // undici reports "fetch failed" and puts the reason (ENOTFOUND, ...) in `cause`.
  const reason = error.cause instanceof Error ? error.cause.message : error.message;
  return new TossApiError(`Network request failed: ${reason}`, {
    code: NETWORK_ERROR,
  });
}

/**
 * The error's message. An empty one, such as a refused connection to several
 * addresses, falls back to the error's code, then its name.
 */
export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  if (error.message !== '') {
    return error.message;
  }
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : error.name;
}

/** One-line message for the CLI. No stack trace. */
export function formatError(error: unknown): string {
  if (error instanceof TossApiError) {
    const details = [`code: ${error.code}`];
    if (error.status !== undefined) {
      details.push(`status: ${String(error.status)}`);
    }
    if (error.requestId !== undefined) {
      details.push(`requestId: ${error.requestId}`);
    }
    return `Error: ${error.message} (${details.join(', ')})`;
  }
  return `Error: ${errorMessage(error)}`;
}
