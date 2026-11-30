import type { SendDeps } from '../../src/http/send.js';

export interface RecordedRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: string | undefined;
}

export type Handler = (request: RecordedRequest) => Response | Error;

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/**
 * A fake HTTP layer for `send`. Each request goes to `handle`, or to the next
 * queued outcome when given an array. Sleeps resolve at once and are recorded.
 */
export function fakeHttp(handle: Handler | (Response | Error)[]) {
  const requests: RecordedRequest[] = [];
  const sleeps: number[] = [];
  const next: Handler = Array.isArray(handle)
    ? () => handle.shift() ?? new Error('no queued response')
    : handle;

  const deps: Partial<SendDeps> = {
    fetch: async (url, init) => {
      // A real Request shows what goes on the wire, including headers fetch adds.
      const wire = new Request(url, init);
      const body = await wire.text();
      const request: RecordedRequest = {
        method: wire.method,
        url,
        headers: Object.fromEntries(wire.headers.entries()),
        body: body === '' ? undefined : body,
      };
      requests.push(request);
      const outcome = next(request);
      if (outcome instanceof Error) {
        throw outcome;
      }
      return outcome;
    },
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5,
    baseUrl: 'https://api.test',
  };
  return { deps, requests, sleeps };
}
