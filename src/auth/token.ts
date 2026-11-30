import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Credentials } from '../config/env.js';
import { send, type SendDeps } from '../http/send.js';

export const TOKEN_FILE_NAME = 'token.json';

/** Treat a token as expired this long before its real expiry. */
export const EXPIRY_SKEW_MS = 60_000;

const FILE_MODE = 0o600;

export interface StoredToken {
  /** The client that owns the token. A token is reused only for this client. */
  clientId: string;
  accessToken: string;
  tokenType: 'Bearer';
  /** Lifetime in seconds as returned by the API. */
  expiresIn: number;
  issuedAt: string;
  expiresAt: string;
}

export interface TokenContext {
  stateDir: string;
  now: () => Date;
  http?: Partial<SendDeps>;
}

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export function tokenFilePath(stateDir: string): string {
  return join(stateDir, TOKEN_FILE_NAME);
}

function isTokenResponse(value: unknown): value is TokenResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const body = value as Record<string, unknown>;
  return (
    typeof body.access_token === 'string' &&
    body.access_token !== '' &&
    typeof body.token_type === 'string' &&
    body.token_type.toLowerCase() === 'bearer' &&
    typeof body.expires_in === 'number' &&
    Number.isFinite(body.expires_in) &&
    body.expires_in > 0
  );
}

function isStoredToken(value: unknown): value is StoredToken {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const token = value as Record<string, unknown>;
  return (
    typeof token.clientId === 'string' &&
    typeof token.accessToken === 'string' &&
    token.accessToken !== '' &&
    token.tokenType === 'Bearer' &&
    typeof token.expiresIn === 'number' &&
    typeof token.issuedAt === 'string' &&
    typeof token.expiresAt === 'string' &&
    !Number.isNaN(Date.parse(token.expiresAt))
  );
}

/**
 * Issues a new token and saves it to `<stateDir>/token.json`.
 * The API keeps one valid token per client, so this revokes the previous one.
 */
export async function issueToken(
  creds: Credentials,
  ctx: TokenContext,
): Promise<StoredToken> {
  const body = await send<unknown>(
    {
      method: 'POST',
      path: '/oauth2/token',
      form: {
        grant_type: 'client_credentials',
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
      },
    },
    ctx.http,
  );
  if (!isTokenResponse(body)) {
    throw new Error('Unexpected response from POST /oauth2/token');
  }

  const issuedAt = ctx.now();
  const token: StoredToken = {
    clientId: creds.clientId,
    accessToken: body.access_token,
    tokenType: 'Bearer',
    expiresIn: body.expires_in,
    issuedAt: issuedAt.toISOString(),
    expiresAt: new Date(issuedAt.getTime() + body.expires_in * 1000).toISOString(),
  };
  const path = tokenFilePath(ctx.stateDir);
  writeFileSync(path, `${JSON.stringify(token, null, 2)}\n`, { mode: FILE_MODE });
  // writeFile's mode applies only on create; tighten a pre-existing file too.
  chmodSync(path, FILE_MODE);
  return token;
}

/** The saved token, or `undefined` when the file is missing or invalid. */
export function readStoredToken(stateDir: string): StoredToken | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(tokenFilePath(stateDir), 'utf8'));
    return isStoredToken(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function isUsable(token: StoredToken, now: Date): boolean {
  return Date.parse(token.expiresAt) - EXPIRY_SKEW_MS > now.getTime();
}

/** The saved token when it belongs to this client and is still usable, else a new one. */
export async function getAccessToken(
  creds: Credentials,
  ctx: TokenContext,
): Promise<StoredToken> {
  const stored = readStoredToken(ctx.stateDir);
  if (stored?.clientId === creds.clientId && isUsable(stored, ctx.now())) {
    return stored;
  }
  return issueToken(creds, ctx);
}

/** Deletes the saved token. Returns false when there was none. */
export function purgeToken(stateDir: string): boolean {
  try {
    rmSync(tokenFilePath(stateDir));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}
