import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getAccessToken,
  issueToken,
  isUsable,
  readStoredToken,
  type StoredToken,
  type TokenContext,
} from '../../src/auth/token.js';
import { TossApiError } from '../../src/http/errors.js';
import { fakeHttp, json } from '../support/fake-http.js';

const creds = { clientId: 'client-1', clientSecret: 's3cr3t' };
const NOW = new Date('2026-11-28T00:00:00.000Z');

let stateDir: string;

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'toss-token-'));
});

afterEach(async () => {
  await rm(stateDir, { recursive: true, force: true });
});

function tokenServer() {
  let issued = 0;
  return fakeHttp(() => {
    issued += 1;
    return json(200, { access_token: `tok-${String(issued)}`, token_type: 'Bearer', expires_in: 86400 });
  });
}

function context(http: ReturnType<typeof fakeHttp>, now = NOW): TokenContext {
  return { stateDir, now: () => now, http: http.deps };
}

function stored(overrides: Partial<StoredToken> = {}): StoredToken {
  return {
    clientId: creds.clientId,
    accessToken: 'saved-token',
    tokenType: 'Bearer',
    expiresIn: 3600,
    issuedAt: '2026-11-27T23:30:00.000Z',
    expiresAt: '2026-11-28T00:30:00.000Z',
    ...overrides,
  };
}

async function save(token: unknown): Promise<void> {
  await writeFile(join(stateDir, 'token.json'), JSON.stringify(token));
}

describe('issueToken', () => {
  it('posts client credentials as a form and saves a private token.json', async () => {
    const http = tokenServer();

    const token = await issueToken(creds, context(http));

    const [request] = http.requests;
    expect(request?.method).toBe('POST');
    expect(request?.url.pathname).toBe('/oauth2/token');
    expect(request?.headers['content-type']).toContain('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(request?.body))).toEqual({
      grant_type: 'client_credentials',
      client_id: 'client-1',
      client_secret: 's3cr3t',
    });

    expect(token).toEqual({
      clientId: 'client-1',
      accessToken: 'tok-1',
      tokenType: 'Bearer',
      expiresIn: 86400,
      issuedAt: '2026-11-28T00:00:00.000Z',
      expiresAt: '2026-11-29T00:00:00.000Z',
    });
    const path = join(stateDir, 'token.json');
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(token);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(readStoredToken(stateDir)).toEqual(token);
  });

  it('tightens the mode of an existing token.json', async () => {
    await writeFile(join(stateDir, 'token.json'), '{}', { mode: 0o644 });

    await issueToken(creds, context(tokenServer()));

    expect((await stat(join(stateDir, 'token.json'))).mode & 0o777).toBe(0o600);
  });

  it('throws the OAuth2 error and keeps the saved token', async () => {
    await save(stored());
    const http = fakeHttp([json(401, { error: 'invalid_client', error_description: 'Client authentication failed.' })]);

    await expect(issueToken(creds, context(http))).rejects.toMatchObject({
      status: 401,
      code: 'invalid_client',
    });
    expect(readStoredToken(stateDir)).toEqual(stored());
  });

  it('rejects a malformed token response', async () => {
    const http = fakeHttp([json(200, { access_token: 'tok', token_type: 'Bearer' })]);

    const error = await issueToken(creds, context(http)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TossApiError);
    expect(readStoredToken(stateDir)).toBeUndefined();
  });
});

describe('readStoredToken', () => {
  it('returns undefined when the file is missing, corrupt, or the wrong shape', async () => {
    expect(readStoredToken(stateDir)).toBeUndefined();
    await writeFile(join(stateDir, 'token.json'), '{not json');
    expect(readStoredToken(stateDir)).toBeUndefined();
    await save({ accessToken: 'x' });
    expect(readStoredToken(stateDir)).toBeUndefined();
  });
});

describe('isUsable', () => {
  it('treats a token as expired 60 seconds before expiresAt', () => {
    const token = stored({ expiresAt: '2026-11-28T00:01:00.000Z' });

    expect(isUsable(token, new Date('2026-11-27T23:59:59.999Z'))).toBe(true);
    expect(isUsable(token, NOW)).toBe(false);
  });
});

describe('getAccessToken', () => {
  it('reuses a usable saved token without calling the API', async () => {
    await save(stored());
    const http = tokenServer();

    const token = await getAccessToken(creds, context(http));

    expect(token.accessToken).toBe('saved-token');
    expect(http.requests).toEqual([]);
  });

  it('issues and saves a new token when the saved one is expired', async () => {
    await save(stored({ expiresAt: '2026-11-28T00:00:30.000Z' }));
    const http = tokenServer();

    const token = await getAccessToken(creds, context(http));

    expect(token.accessToken).toBe('tok-1');
    expect(readStoredToken(stateDir)?.accessToken).toBe('tok-1');
  });

  it('issues a new token when the saved one belongs to another client', async () => {
    await save(stored({ clientId: 'other-client' }));
    const http = tokenServer();

    const token = await getAccessToken(creds, context(http));

    expect(token.accessToken).toBe('tok-1');
    expect(token.clientId).toBe('client-1');
  });
});
