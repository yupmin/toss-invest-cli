import { describe, expect, it } from 'vitest';
import { TossApiError } from '../../src/http/errors.js';
import { send } from '../../src/http/send.js';
import { fakeHttp, json } from '../support/fake-http.js';

const rateLimited = (headers: Record<string, string> = {}) =>
  json(429, { error: { code: 'rate-limit-exceeded', message: 'slow down' } }, headers);

const unavailable = () => new Response('', { status: 503 });

describe('send', () => {
  it('returns the parsed body and sends query, token and JSON body', async () => {
    const http = fakeHttp([json(200, { ok: true })]);

    const result = await send<{ ok: boolean }>(
      {
        method: 'POST',
        path: '/api/v1/orders',
        query: { symbol: 'A005930', limit: 5, skip: undefined },
        json: { side: 'BUY' },
        token: 'tok',
      },
      http.deps,
    );

    expect(result).toEqual({ ok: true });
    const [request] = http.requests;
    expect(request?.url.toString()).toBe('https://api.test/api/v1/orders?symbol=A005930&limit=5');
    expect(request?.headers.authorization).toBe('Bearer tok');
    expect(request?.headers['content-type']).toBe('application/json');
    expect(request?.body).toBe('{"side":"BUY"}');
  });

  it('waits Retry-After seconds after a 429 and then succeeds', async () => {
    const http = fakeHttp([rateLimited({ 'Retry-After': '2' }), json(200, { ok: true })]);

    const result = await send({ method: 'GET', path: '/api/v1/prices' }, http.deps);

    expect(result).toEqual({ ok: true });
    expect(http.sleeps).toEqual([2000]);
  });

  it('backs off exponentially with jitter on a 429 without Retry-After, for POST too', async () => {
    const http = fakeHttp([rateLimited(), rateLimited(), rateLimited(), json(200, {})]);

    await send({ method: 'POST', path: '/api/v1/orders', json: {} }, http.deps);

    // random() is 0.5, so jitter is 500ms on top of 1s, 2s, 4s.
    expect(http.sleeps).toEqual([1500, 2500, 4500]);
  });

  it('gives up after maxRetries and throws the API error', async () => {
    const http = fakeHttp(() => rateLimited({ 'Retry-After': '1', 'X-Request-Id': 'req-1' }));

    const error = await send({ method: 'GET', path: '/x' }, { ...http.deps, maxRetries: 2 }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(TossApiError);
    expect(error).toMatchObject({ status: 429, code: 'rate-limit-exceeded', requestId: 'req-1' });
    expect(http.requests).toHaveLength(3);
  });

  it('retries a GET on 503', async () => {
    const http = fakeHttp([unavailable(), json(200, { ok: true })]);

    await expect(send({ method: 'GET', path: '/x' }, http.deps)).resolves.toEqual({ ok: true });
    expect(http.sleeps).toEqual([1500]);
  });

  it('does not retry a POST on 503', async () => {
    const http = fakeHttp([unavailable(), json(200, {})]);

    await expect(send({ method: 'POST', path: '/x' }, http.deps)).rejects.toMatchObject({
      status: 503,
      code: 'http-503',
    });
    expect(http.requests).toHaveLength(1);
  });

  it('retries a GET after a network failure and reports network-error when it persists', async () => {
    const failure = new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') });
    const http = fakeHttp(() => failure);

    const error = await send({ method: 'GET', path: '/x' }, http.deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TossApiError);
    expect(error).toMatchObject({ code: 'network-error', status: undefined });
    expect(http.requests).toHaveLength(4);
  });

  it('does not retry a POST after a network failure', async () => {
    const http = fakeHttp(() => new TypeError('fetch failed'));

    await expect(send({ method: 'POST', path: '/x' }, http.deps)).rejects.toMatchObject({
      code: 'network-error',
    });
    expect(http.requests).toHaveLength(1);
  });

  it.each(['PUT', 'PATCH', 'DELETE', 'POST'] as const)('does not retry a %s on 502, 503, 504 or a network failure', async (method) => {
    for (const outcome of [502, 503, 504].map((status) => new Response('', { status }))) {
      const http = fakeHttp([outcome, json(200, {})]);
      await expect(send({ method, path: '/x' }, http.deps)).rejects.toMatchObject({ status: outcome.status });
      expect(http.requests).toHaveLength(1);
    }
    const http = fakeHttp([new TypeError('fetch failed'), json(200, {})]);
    await expect(send({ method, path: '/x' }, http.deps)).rejects.toMatchObject({ code: 'network-error' });
    expect(http.requests).toHaveLength(1);
  });

  it.each([502, 504])('retries a GET on %i', async (status) => {
    const http = fakeHttp([new Response('', { status }), json(200, { ok: true })]);

    await expect(send({ method: 'GET', path: '/x' }, http.deps)).resolves.toEqual({ ok: true });
    expect(http.requests).toHaveLength(2);
  });

  it('does not retry other client errors', async () => {
    const http = fakeHttp([json(400, { error: { code: 'invalid-request', message: 'bad' } })]);

    await expect(send({ method: 'GET', path: '/x' }, http.deps)).rejects.toMatchObject({
      status: 400,
      code: 'invalid-request',
    });
    expect(http.sleeps).toEqual([]);
  });
});
