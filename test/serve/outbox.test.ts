import { describe, expect, it } from 'vitest';
import { bearerToken, grokBotWebhook, OutboxWorker } from '../../src/serve/outbox.js';
import type { AlertStore } from '../../src/serve/store.js';
import { events, monitorFor, nvda, seededStore, silentLog, trade } from './support.js';

const CONFIG = nvda({ type: 'PRICE', operator: 'GTE', threshold: 195 });

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

const GROK = grokBotWebhook({ GROK_BOT_WEBHOOK_URL: 'https://hooks.example.com/grok', GROK_BOT_WEBHOOK_KEY: 'grok-secret' });
const WEBHOOKS = GROK === undefined ? [] : [GROK];

function setup(responses: (number | Error)[], webhooks = WEBHOOKS) {
  const store = seededStore(CONFIG);
  const { monitor } = monitorFor(store);
  monitor.handle(trade(190, 0));
  monitor.handle(trade(196, 1));
  let clock = 1_000_000;
  const sent: Sent[] = [];
  const worker = new OutboxWorker({
    store,
    log: silentLog,
    webhooks,
    now: () => clock,
    random: () => 0,
    fetch: (url, init) => {
      sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
      const next = responses.shift() ?? new Error('no response queued');
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(new Response(null, { status: next }));
    },
  });
  return { store, worker, sent, advance: (ms: number) => { clock += ms; } };
}

function delivery(store: AlertStore) {
  return store.db.prepare('SELECT status, attempt_count, http_status FROM webhook_deliveries').get();
}

describe('OutboxWorker', () => {
  it('posts the event with the secret as a Bearer token and the event ID as idempotency key', async () => {
    const { store, worker, sent } = setup([200]);
    await worker.runOnce();
    const [event] = events(store);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://hooks.example.com/grok');
    expect(sent[0]?.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'Bearer grok-secret',
      'Idempotency-Key': (JSON.parse(event?.payload ?? '{}') as { eventId: string }).eventId,
    });
    expect(delivery(store)).toEqual({ status: 'SUCCESS', attempt_count: 1, http_status: 200 });
  });

  it('accepts the key or the full header copied from Grok Bot', () => {
    expect(bearerToken('grok-secret')).toBe('grok-secret');
    expect(bearerToken('Bearer grok-secret')).toBe('grok-secret');
    expect(bearerToken(' Authorization: Bearer grok-secret\n')).toBe('grok-secret');
    expect(bearerToken('Bearer ')).toBeUndefined();
    expect(bearerToken(undefined)).toBeUndefined();
  });

  it('retries 429, 5xx and network errors after a backoff', async () => {
    const { store, worker, sent, advance } = setup([429, 503, new Error('socket hang up'), 204]);
    await worker.runOnce();
    expect(delivery(store)).toMatchObject({ status: 'RETRY', attempt_count: 1, http_status: 429 });
    await worker.runOnce();
    expect(sent).toHaveLength(1); // not due yet
    for (const wait of [5000, 10_000, 20_000]) {
      advance(wait);
      await worker.runOnce();
    }
    expect(sent).toHaveLength(4);
    expect(delivery(store)).toEqual({ status: 'SUCCESS', attempt_count: 4, http_status: 204 });
  });

  it('fails a 4xx at once', async () => {
    const { store, worker, sent } = setup([400]);
    await worker.runOnce();
    expect(delivery(store)).toEqual({ status: 'FAILED', attempt_count: 1, http_status: 400 });
    await worker.runOnce();
    expect(sent).toHaveLength(1);
  });

  it('stops after 3 retries beyond the first attempt', async () => {
    const { store, worker, sent, advance } = setup([500, 500, 500, 500, 500]);
    for (let i = 0; i < 6; i++) {
      await worker.runOnce();
      advance(60_000);
    }
    expect(sent).toHaveLength(4);
    expect(delivery(store)).toMatchObject({ status: 'FAILED', attempt_count: 4 });
  });

  it('takes back a delivery whose worker died mid-send once the lease expires', async () => {
    const { store, worker, sent, advance } = setup([200]);
    store.claimDue(1_000_000, 10, 40_000); // a previous process claimed it, then crashed
    await worker.runOnce();
    expect(sent).toHaveLength(0);
    advance(10_000 + 30_000);
    await worker.runOnce();
    expect(sent).toHaveLength(1);
    expect(delivery(store)).toEqual({ status: 'SUCCESS', attempt_count: 2, http_status: 200 });
  });

  it('fails a delivery whose last allowed attempt was lost to a crash', async () => {
    const { store, worker, sent, advance } = setup([503, 503, 503]);
    for (let i = 0; i < 3; i++) {
      await worker.runOnce();
      advance(60_000);
    }
    store.claimDue(1_000_000 + 180_000, 10, 40_000); // attempt 4 of 4, then the process dies
    advance(60_000);
    await worker.runOnce();
    expect(sent).toHaveLength(3);
    expect(delivery(store)).toMatchObject({ status: 'FAILED' });
  });

  it('sends to the URL configured now', async () => {
    const moved = [{ name: 'grok-bot', url: 'https://moved.example.com/grok', key: 'grok-secret' }];
    const { store, worker, sent } = setup([500], moved);
    await worker.runOnce();
    expect(sent.map((s) => s.url)).toEqual(['https://moved.example.com/grok']);
    expect(delivery(store)).toMatchObject({ status: 'RETRY', attempt_count: 1 });
  });

  it('fails without sending a delivery whose webhook is no longer configured', async () => {
    const { store, worker, sent } = setup([200], []);
    await worker.runOnce();
    expect(sent).toHaveLength(0);
    expect(delivery(store)).toMatchObject({ status: 'FAILED' });
  });
});

describe('OutboxWorker with a disabled webhook', () => {
  it('keeps its deliveries waiting until the webhook is enabled again', async () => {
    const { store, worker, sent } = setup([200], []);
    store.syncWebhooks([], 0);
    await worker.runOnce();
    expect(sent).toHaveLength(0);
    expect(delivery(store)).toMatchObject({ status: 'PENDING', attempt_count: 0 });
  });
});

describe('grokBotWebhook', () => {
  it('reads the URL and the key from the environment and refuses plain http or a missing key', () => {
    const url = 'https://hooks.example.com/grok';
    expect(grokBotWebhook({})).toBeUndefined();
    expect(grokBotWebhook({ GROK_BOT_WEBHOOK_URL: url, GROK_BOT_WEBHOOK_KEY: 'Bearer grok-secret' })).toEqual({
      name: 'grok-bot',
      url,
      key: 'grok-secret',
    });
    expect(() => grokBotWebhook({ GROK_BOT_WEBHOOK_URL: url })).toThrow('GROK_BOT_WEBHOOK_KEY is not set');
    expect(() => grokBotWebhook({ GROK_BOT_WEBHOOK_URL: 'http://hooks.example.com', GROK_BOT_WEBHOOK_KEY: 'k' })).toThrow('https');
  });
});
