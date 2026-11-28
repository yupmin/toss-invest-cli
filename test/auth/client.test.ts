import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { callApi, type ApiContext } from '../../src/auth/client.js';
import { readStoredToken } from '../../src/auth/token.js';
import { fakeHttp, json, type RecordedRequest } from '../support/fake-http.js';

let stateDir: string;

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'toss-client-'));
});

afterEach(async () => {
  await rm(stateDir, { recursive: true, force: true });
});

const unauthorized = (code: string) =>
  json(401, { error: { requestId: 'req-1', code, message: code } });

/**
 * Token endpoint issues tok-1, tok-2, ...; the API answers with the next
 * queued response and records which token each call carried.
 */
function server(apiResponses: Response[]) {
  let issued = 0;
  const apiCalls: (string | undefined)[] = [];
  const http = fakeHttp((request: RecordedRequest) => {
    if (request.url.pathname === '/oauth2/token') {
      issued += 1;
      return json(200, { access_token: `tok-${String(issued)}`, token_type: 'Bearer', expires_in: 86400 });
    }
    apiCalls.push(request.headers.authorization);
    return apiResponses.shift() ?? new Error('no queued response');
  });
  const ctx: ApiContext = {
    credentials: { clientId: 'client-1', clientSecret: 's3cr3t' },
    stateDir,
    now: () => new Date('2026-11-28T00:00:00.000Z'),
    http: http.deps,
  };
  return { ctx, apiCalls, issuedCount: () => issued };
}

describe('callApi', () => {
  it('issues a token on first use and reuses it for later calls', async () => {
    const s = server([json(200, { n: 1 }), json(200, { n: 2 })]);

    expect(await callApi({ method: 'GET', path: '/api/v1/accounts' }, s.ctx)).toEqual({ n: 1 });
    expect(await callApi({ method: 'GET', path: '/api/v1/accounts' }, s.ctx)).toEqual({ n: 2 });

    expect(s.apiCalls).toEqual(['Bearer tok-1', 'Bearer tok-1']);
    expect(s.issuedCount()).toBe(1);
  });

  it.each(['expired-token', 'token-revoked'])(
    'reissues the token once and retries on 401 %s',
    async (code) => {
      const s = server([unauthorized(code), json(200, { ok: true })]);

      const result = await callApi({ method: 'GET', path: '/api/v1/accounts' }, s.ctx);

      expect(result).toEqual({ ok: true });
      expect(s.apiCalls).toEqual(['Bearer tok-1', 'Bearer tok-2']);
      expect(readStoredToken(stateDir)?.accessToken).toBe('tok-2');
    },
  );

  it('does not loop when the new token is rejected too', async () => {
    const s = server([unauthorized('expired-token'), unauthorized('expired-token'), json(200, {})]);

    await expect(callApi({ method: 'GET', path: '/api/v1/accounts' }, s.ctx)).rejects.toMatchObject({
      status: 401,
      code: 'expired-token',
    });
    expect(s.apiCalls).toHaveLength(2);
    expect(s.issuedCount()).toBe(2);
  });

  it('does not reissue on other 401 codes', async () => {
    const s = server([unauthorized('invalid-token')]);

    await expect(callApi({ method: 'GET', path: '/api/v1/accounts' }, s.ctx)).rejects.toMatchObject({
      code: 'invalid-token',
    });
    expect(s.issuedCount()).toBe(1);
  });
});
