import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAlertCommand } from '../../src/commands/alert.js';
import { AlertStore } from '../../src/serve/store.js';
import { fakeHttp, json } from '../support/fake-http.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-alert-'));
  await mkdir(join(dir, '.state-dir'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const STOCKS: Record<string, object> = {
  NVDA: { symbol: 'NVDA', name: '엔비디아', market: 'NASDAQ', currency: 'USD', status: 'ACTIVE' },
  '005930': { symbol: '005930', name: '삼성전자', market: 'KOSPI', currency: 'KRW', status: 'ACTIVE' },
  OLD: { symbol: 'OLD', name: 'Gone', market: 'NYSE', currency: 'USD', status: 'DELISTED' },
};

const http = fakeHttp((request) => {
  if (request.url.pathname === '/oauth2/token') {
    return json(200, { access_token: 'tok-1', token_type: 'Bearer', expires_in: 86400 });
  }
  const asked = request.url.searchParams.get('symbols') ?? '';
  return json(200, { result: asked.split(',').flatMap((code) => STOCKS[code] ?? []) });
});

interface Sent {
  url: string;
  init: RequestInit;
}

async function run(args: string[], env: NodeJS.ProcessEnv = {}, status = 200) {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const sent: Sent[] = [];
  const command = createAlertCommand({
    cwd: () => dir,
    isTTY: () => false,
    context: () => ({
      credentials: { clientId: 'client-1', clientSecret: 's3cr3t' },
      stateDir: join(dir, '.state-dir'),
      now: () => new Date('2026-11-29T00:00:00.000Z'),
      http: http.deps,
    }),
    env,
    fetch: (url, init) => {
      sent.push({ url, init });
      return Promise.resolve(new Response(null, { status }));
    },
    now: () => Date.parse('2026-11-29T00:00:00.000Z'),
  });
  for (const each of [command, ...command.commands]) {
    each.exitOverride().configureOutput({ writeErr: () => undefined });
  }
  await command.parseAsync(args, { from: 'user' });
  return { out: log.mock.calls.map((call) => String(call[0])), sent };
}

const jsonOut = async (args: string[]) => JSON.parse((await run(args)).out.join('\n')) as unknown;

describe('alert symbols', () => {
  it('adds a symbol with the name, market and currency Toss reports', async () => {
    expect((await run(['add-symbol', 'nvda'])).out).toEqual(['Added NVDA (엔비디아, US, USD, enabled)']);
    expect((await run(['add-symbol', '005930', '--enabled', '0'])).out).toEqual([
      'Added 005930 (삼성전자, KR, KRW, disabled)',
    ]);
    expect(await jsonOut(['list-symbol'])).toEqual([
      { id: 1, symbol: 'NVDA', name: '엔비디아', market: 'US', currency: 'USD', enabled: true, alerts: 0 },
      { id: 2, symbol: '005930', name: '삼성전자', market: 'KR', currency: 'KRW', enabled: false, alerts: 0 },
    ]);
  });

  it('updates a symbol added before', async () => {
    await run(['add-symbol', 'NVDA']);
    expect((await run(['add-symbol', 'NVDA', '--enabled', '0'])).out).toEqual(['Updated NVDA (엔비디아, US, USD, disabled)']);
  });

  it('refuses unknown and delisted symbols and an --enabled other than 0 or 1', async () => {
    await expect(run(['add-symbol', 'NOPE'])).rejects.toThrow('NOPE is not a Toss stock code');
    await expect(run(['add-symbol', 'OLD'])).rejects.toThrow('OLD is delisted');
    await expect(run(['add-symbol', 'NVDA', '--enabled', 'yes'])).rejects.toThrow('must be 0 or 1');
  });

  it('removes a symbol with its alerts', async () => {
    await run(['add-symbol', 'NVDA']);
    await run(['add-alert', 'NVDA', '--type', 'PRICE', '--operator', 'GTE', '--threshold', '200']);
    expect((await run(['remove-symbol', 'NVDA'])).out).toEqual(['Removed NVDA and its 1 alert(s)']);
    expect(await jsonOut(['list-symbol'])).toEqual([]);
    await expect(run(['remove-symbol', 'NVDA'])).rejects.toThrow('NVDA is not added');
  });
});

describe('alert rules', () => {
  beforeEach(async () => {
    await run(['add-symbol', 'NVDA']);
  });

  it('adds, lists and removes alerts by ID', async () => {
    expect((await run(['add-alert', 'NVDA', '--type', 'PRICE', '--operator', 'GTE', '--threshold', '200'])).out).toEqual([
      'Added alert 1 to NVDA: NVDA PRICE GTE 200',
    ]);
    await run(['add-alert', 'NVDA', '--type', 'PERCENT_CHANGE', '--operator', 'LTE', '--threshold', '-3',
      '--window-seconds', '300', '--cooldown-seconds', '600', '--name', 'NVDA 5m drop']);
    expect(await jsonOut(['list-alert', 'NVDA'])).toMatchObject([
      { id: 1, type: 'PRICE', operator: 'GTE', threshold: 200, windowSeconds: null, cooldownSeconds: 1800 },
      { id: 2, name: 'NVDA 5m drop', type: 'PERCENT_CHANGE', threshold: -3, windowSeconds: 300, cooldownSeconds: 600 },
    ]);
    expect((await run(['remove-alert', 'NVDA', '--id', '1'])).out).toEqual(['Removed alert 1 from NVDA']);
    await expect(run(['remove-alert', 'NVDA', '--id', '1'])).rejects.toThrow('NVDA has no alert 1');
  });

  it('refuses rules serve cannot evaluate', async () => {
    const add = (...extra: string[]) => run(['add-alert', 'NVDA', '--operator', 'GTE', ...extra]);
    await expect(add('--type', 'PERCENT_CHANGE', '--threshold', '3')).rejects.toThrow('window seconds are required');
    await expect(add('--type', 'PRICE', '--threshold', '3', '--window-seconds', '60')).rejects.toThrow('allowed only there');
    await expect(add('--type', 'PRICE', '--threshold', '-1')).rejects.toThrow('must be positive');
    await expect(add('--type', 'PERCENT_CHANGE', '--threshold', '3', '--window-seconds', '7200')).rejects.toThrow('1 to 3600');
    await expect(add('--type', 'VOLUME', '--threshold', '3')).rejects.toThrow('Allowed choices');
    await expect(add('--type', 'PRICE', '--threshold', 'abc')).rejects.toThrow('must be a number');
    expect(await jsonOut(['list-alert', 'NVDA'])).toEqual([]);
  });
});

describe('alert Grok Bot webhook', () => {
  it('saves the URL and the key from a pasted header to .env', async () => {
    const { out } = await run([
      'update-grok-bot-webhook', '--url', 'https://hooks.example.com/grok', '--key', 'Authorization: Bearer grok-secret-key',
    ]);
    expect(out[0]).toBe('GROK_BOT_WEBHOOK_URL=https://hooks.example.com/grok');
    expect(out[1]).not.toContain('grok-secret-key');
    const env = await readFile(join(dir, '.env'), 'utf8');
    expect(env).toContain("GROK_BOT_WEBHOOK_URL='https://hooks.example.com/grok'");
    expect(env).toContain("GROK_BOT_WEBHOOK_KEY='grok-secret-key'");
    await run(['update-grok-bot-webhook', '--key', 'rotated-key']);
    const rotated = await readFile(join(dir, '.env'), 'utf8');
    expect(rotated).toContain("GROK_BOT_WEBHOOK_URL='https://hooks.example.com/grok'");
    expect(rotated).toContain("GROK_BOT_WEBHOOK_KEY='rotated-key'");
    await expect(run(['update-grok-bot-webhook', '--url', 'http://hooks.example.com'])).rejects.toThrow('https');
    await expect(run(['update-grok-bot-webhook'])).rejects.toThrow('give --url, --key or both');
  });

  it('sends a test event with the key as a Bearer token', async () => {
    const env = { GROK_BOT_WEBHOOK_URL: 'https://hooks.example.com/grok', GROK_BOT_WEBHOOK_KEY: 'grok-secret' };
    const { out, sent } = await run(['test-grok-bot-webhook'], env);
    expect(out[0]).toMatch(/^Grok Bot webhook answered HTTP 200 \(event [0-9a-f-]{36}\)$/);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://hooks.example.com/grok');
    expect(sent[0]?.init.headers).toMatchObject({ Authorization: 'Bearer grok-secret' });
    expect(JSON.parse(sent[0]?.init.body as string)).toMatchObject({ eventType: 'TEST', provider: 'tossinvest' });
    await expect(run(['test-grok-bot-webhook'], env, 401)).rejects.toThrow('HTTP 401');
    await expect(run(['test-grok-bot-webhook'], {})).rejects.toThrow('GROK_BOT_WEBHOOK_URL is not set');
  });
});

it('writes where a running serve sees the change', async () => {
  const serve = new AlertStore(join(dir, '.state-dir', 'market-alert.db'));
  const before = serve.dataVersion();
  await run(['add-symbol', 'NVDA']);
  expect(serve.dataVersion()).not.toBe(before);
  expect(serve.instruments().map((i) => i.symbol)).toEqual(['NVDA']);
  serve.close();
});
