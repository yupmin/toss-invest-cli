import { loadApiBaseUrl } from '../config/api-base-url.js';
import { loadCredentials, type Credentials } from '../config/env.js';
import { ensureStateDir } from '../config/state-dir.js';
import { TossApiError } from '../http/errors.js';
import { send, type ApiRequest } from '../http/send.js';
import { getAccessToken, issueToken, type TokenContext } from './token.js';

export interface ApiContext extends TokenContext {
  credentials: Credentials;
}

/** Context for the CLI root `cwd`: credentials from `.env` or the environment, token in `.state-dir`. */
export function createApiContext(cwd: string): ApiContext {
  return {
    credentials: loadCredentials(cwd),
    stateDir: ensureStateDir(cwd),
    now: () => new Date(),
    http: { baseUrl: loadApiBaseUrl(cwd) },
  };
}

const STALE_TOKEN_CODES = new Set(['expired-token', 'token-revoked']);

function isStaleToken(error: unknown): boolean {
  return (
    error instanceof TossApiError &&
    error.status === 401 &&
    STALE_TOKEN_CODES.has(error.code)
  );
}

/**
 * Calls an authenticated API. Uses the saved token when usable. When the
 * server reports the token expired or revoked, issues a new one and retries
 * exactly once.
 */
export async function callApi<T>(request: ApiRequest, ctx: ApiContext): Promise<T> {
  const token = await getAccessToken(ctx.credentials, ctx);
  try {
    return await send<T>({ ...request, token: token.accessToken }, ctx.http);
  } catch (error) {
    if (!isStaleToken(error)) {
      throw error;
    }
  }
  const fresh = await issueToken(ctx.credentials, ctx);
  return send<T>({ ...request, token: fresh.accessToken }, ctx.http);
}
