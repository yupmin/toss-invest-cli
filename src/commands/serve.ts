import { resolve } from 'node:path';
import { createApiContext } from '../auth/client.js';
import { getAccessToken, issueToken } from '../auth/token.js';
import { loadEnvFile } from '../config/env.js';
import { ensureStateDir } from '../config/state-dir.js';
import { jsonLogger } from '../serve/log.js';
import { Monitor } from '../serve/monitor.js';
import { grokBotWebhook, OutboxWorker, WEBHOOK_URL_ENV } from '../serve/outbox.js';
import { createReferenceLoader } from '../serve/reference.js';
import type { Instrument } from '../serve/domain.js';
import { AlertStore, type Retention } from '../serve/store.js';
import { TossTradeStream, type SocketLike } from '../serve/toss-stream.js';

const PRICE_FLUSH_MS = 1000;
const PURGE_MS = 3_600_000;
/** How often serve checks the database for symbols and rules changed by `alert` commands. */
const RELOAD_MS = 2000;
const HEARTBEAT_MS = 60_000;
const RETENTION: Retention = { priceHistoryDays: 7, webhookDeliveryDays: 90 };

export interface DbOption {
  db?: string;
}

export function alertDbPath(cwd: string, db: string | undefined): string {
  return db ?? resolve(ensureStateDir(cwd), 'market-alert.db');
}

export async function serve(options: DbOption): Promise<void> {
  const cwd = process.cwd();
  loadEnvFile(cwd);
  const ctx = createApiContext(cwd);
  const log = jsonLogger();
  const now = () => Date.now();

  const webhook = grokBotWebhook(process.env);
  const webhooks = webhook === undefined ? [] : [webhook];

  const dbPath = alertDbPath(cwd, options.db);
  const store = new AlertStore(dbPath);
  store.syncWebhooks(webhooks.map((hook) => hook.name), now());

  const outbox = new OutboxWorker({ store, log, fetch: (url, init) => fetch(url, init), webhooks, now, random: Math.random });
  const monitor = new Monitor({
    store,
    log,
    now,
    loadReference: createReferenceLoader(ctx),
    onAlert: () => { outbox.notify(); },
  });

  const instruments = monitor.instruments();
  if (instruments.length === 0) {
    store.close();
    throw new Error('No enabled symbols. Add one with alert add-symbol <symbol>.');
  }
  if (webhook === undefined) log.warn(`${WEBHOOK_URL_ENV} is not set; alerts are recorded but not sent`);

  const stream = new TossTradeStream(
    {
      openSocket: (url, accessToken) =>
        // The handlers take an Event the stream never reads.
        new WebSocket(url, { headers: { Authorization: `Bearer ${accessToken}` } }) as unknown as SocketLike,
      getToken: async (forceNew) => {
        const token = forceNew ? await issueToken(ctx.credentials, ctx) : await getAccessToken(ctx.credentials, ctx);
        return { accessToken: token.accessToken, issuedAt: Date.parse(token.issuedAt), expiresAt: Date.parse(token.expiresAt) };
      },
      log,
      now,
      random: Math.random,
      heartbeatMs: HEARTBEAT_MS,
    },
    instruments,
    {
      onTrade: (event) => { monitor.handle(event); },
      onSubscribed: (fresh) => { if (fresh) void monitor.resync(); },
    },
  );

  const labels = (list: Instrument[]) => list.map((i) => `${i.market}:${i.symbol}`);
  const symbolsKey = (list: Instrument[]) => labels(list).join(',');
  let dataVersion = store.dataVersion();
  let declared = symbolsKey(instruments);
  const reload = () => {
    try {
      const version = store.dataVersion();
      if (version === dataVersion) return;
      monitor.reload();
      const symbols = monitor.instruments();
      const key = symbolsKey(symbols);
      if (key === declared) {
        log.info('alert rules reloaded');
      } else {
        if (symbols.length === 0) log.warn('no enabled symbols left; trades are ignored until one is added');
        else log.info('symbols changed, subscribing again', { symbols: labels(symbols) });
        stream.setSymbols(symbols);
        declared = key;
      }
      // Only after the reload took effect, so a failed one runs again on the next tick.
      dataVersion = version;
    } catch (error) {
      log.error('reload failed', { error: String(error) });
    }
  };
  const purge = () => {
    try {
      store.purge(now(), RETENTION);
    } catch (error) {
      log.error('purge failed', { error: String(error) });
    }
  };
  purge();
  const timers = [
    setInterval(() => { monitor.flushPrices(); }, PRICE_FLUSH_MS),
    setInterval(reload, RELOAD_MS),
    setInterval(purge, PURGE_MS),
  ];
  const shutdown = () => {
    log.info('shutting down');
    stream.stop();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  log.info('serve started', { db: dbPath, symbols: labels(instruments) });
  outbox.start();
  await stream.run();

  for (const timer of timers) clearInterval(timer);
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  monitor.flushPrices(true);
  await outbox.stop();
  store.close();
  log.info('stopped');
}
