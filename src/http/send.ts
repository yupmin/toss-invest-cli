import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_API_BASE_URL } from '../config/api-base-url.js';
import { networkError, parseErrorResponse } from './errors.js';

export const BASE_URL = DEFAULT_API_BASE_URL;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A request carries at most one body: a form or a JSON value. */
type RequestBody =
  | { form?: Record<string, string>; json?: never }
  | { json?: unknown; form?: never };

export type ApiRequest = {
  method: HttpMethod;
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
} & RequestBody;

export type SendRequest = ApiRequest & { token?: string };

export interface SendDeps {
  fetch: (url: URL, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  baseUrl: string;
  maxRetries: number;
}

const defaultDeps: SendDeps = {
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => delay(ms),
  random: Math.random,
  baseUrl: BASE_URL,
  maxRetries: 3,
};

const RETRYABLE_GET_STATUSES = new Set([502, 503, 504]);

function backoffMs(attempt: number, random: () => number): number {
  return 1000 * 2 ** attempt + Math.floor(random() * 1000);
}

function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (header === null || header.trim() === '') {
    return undefined;
  }
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

/**
 * How long to wait before retrying, or `undefined` to give up.
 * `attempt` is 0 for the first failure.
 *
 * - 429: the server rejected the request without running it, so any method
 *   retries. Waits `Retry-After` seconds, else exponential backoff.
 * - Network errors and 502/503/504: the request may have reached the server,
 *   so only GET retries. A repeated POST could place an order twice.
 */
export function retryDelayMs(
  attempt: number,
  outcome: Response | Error,
  method: HttpMethod,
  random: () => number,
): number | undefined {
  if (outcome instanceof Response) {
    if (outcome.status === 429) {
      return retryAfterMs(outcome) ?? backoffMs(attempt, random);
    }
    if (!RETRYABLE_GET_STATUSES.has(outcome.status)) {
      return undefined;
    }
  }
  return method === 'GET' ? backoffMs(attempt, random) : undefined;
}

function buildUrl(baseUrl: string, request: SendRequest): URL {
  const url = new URL(request.path, baseUrl);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined) {
      url.searchParams.append(key, String(value));
    }
  }
  return url;
}

function buildInit(request: SendRequest): RequestInit {
  const headers: Record<string, string> = { Accept: 'application/json', ...request.headers };
  if (request.token !== undefined) {
    headers.Authorization = `Bearer ${request.token}`;
  }
  const init: RequestInit = { method: request.method, headers };
  if (request.form !== undefined) {
    // fetch sets Content-Type: application/x-www-form-urlencoded for this body.
    init.body = new URLSearchParams(request.form);
  } else if (request.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(request.json);
  }
  return init;
}

async function attempt(
  deps: SendDeps,
  url: URL,
  init: RequestInit,
): Promise<Response | Error> {
  try {
    return await deps.fetch(url, init);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Sends one API request, retrying per `retryDelayMs`. Resolves with the parsed
 * JSON body of a 2xx response and throws `TossApiError` otherwise. The caller
 * vouches for `T`.
 */
export async function send<T>(
  request: SendRequest,
  overrides: Partial<SendDeps> = {},
): Promise<T> {
  const deps = { ...defaultDeps, ...overrides };
  const url = buildUrl(deps.baseUrl, request);
  const init = buildInit(request);

  for (let tries = 0; ; tries++) {
    const outcome = await attempt(deps, url, init);
    if (outcome instanceof Response && outcome.ok) {
      const text = await outcome.text();
      return (text === '' ? undefined : JSON.parse(text)) as T;
    }

    const wait =
      tries < deps.maxRetries
        ? retryDelayMs(tries, outcome, request.method, deps.random)
        : undefined;
    if (wait === undefined) {
      if (!(outcome instanceof Response)) {
        throw networkError(outcome);
      }
      throw parseErrorResponse(
        outcome.status,
        await outcome.text(),
        outcome.headers.get('x-request-id') ?? undefined,
      );
    }
    if (outcome instanceof Response) {
      await outcome.body?.cancel();
    }
    await deps.sleep(wait);
  }
}
