import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AlertStore } from '../../src/serve/store.js';
import { events, monitorFor, nvda, seededStore, trade } from './support.js';

const CONFIG = nvda({ type: 'PRICE', operator: 'GTE', threshold: 195 });

describe('AlertStore', () => {
  it('updates an added symbol in place and leaves its rules', () => {
    const store = seededStore(CONFIG);
    const result = store.saveSymbol({ symbol: 'NVDA', name: 'NVIDIA', market: 'US', currency: 'USD', enabled: false }, 1);
    expect(result).toBe('updated');
    expect(store.symbols()).toEqual([
      { id: 1, symbol: 'NVDA', name: 'NVIDIA', market: 'US', currency: 'USD', enabled: false, alerts: 1 },
    ]);
    expect(store.instruments()).toEqual([]);
    expect(store.rules()).toEqual([]);
  });

  it('removes a symbol with its rules and their history', () => {
    const store = seededStore(CONFIG);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1));
    monitor.flushPrices(true);
    store.removeSymbol(store.findSymbol('NVDA')?.id ?? 0);
    for (const table of ['instruments', 'alert_rules', 'alert_states', 'alert_events', 'webhook_deliveries', 'price_history']) {
      expect(store.db.prepare(`SELECT count(*) n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });

  it('removes only a rule the symbol has, with its events', () => {
    const store = seededStore([...CONFIG, { symbol: 'AAPL', market: 'US', alerts: [] }]);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1));
    const [rule] = store.listRules(1);
    expect(rule).toMatchObject({ name: 'NVDA PRICE GTE 195', triggerCount: 1, lastTriggeredAt: '2026-11-27T14:30:01.000Z' });
    expect(store.removeRule(2, rule?.id ?? 0)).toBe(false);
    expect(store.removeRule(1, rule?.id ?? 0)).toBe(true);
    expect(store.listRules(1)).toEqual([]);
    expect(events(store)).toEqual([]);
  });

  it('enables the named webhooks and disables the rest', () => {
    const store = seededStore(CONFIG);
    const webhooks = () => store.db.prepare('SELECT name, enabled FROM webhook_endpoints ORDER BY id').all();
    store.syncWebhooks(['other'], 1);
    expect(webhooks()).toEqual([{ name: 'grok-bot', enabled: 0 }, { name: 'other', enabled: 1 }]);
    store.syncWebhooks(['grok-bot'], 2);
    expect(webhooks()).toEqual([{ name: 'grok-bot', enabled: 1 }, { name: 'other', enabled: 0 }]);
  });

  it('sees commits from another connection in the data version', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'alert-store-')), 'shared.db');
    const serve = seededStore(CONFIG, path);
    const cli = new AlertStore(path);
    const before = serve.dataVersion();
    serve.syncWebhooks([], 1);
    expect(serve.dataVersion()).toBe(before);
    cli.saveSymbol({ symbol: 'AAPL', name: null, market: 'US', currency: 'USD', enabled: true }, 1);
    expect(serve.dataVersion()).not.toBe(before);
    cli.close();
    serve.close();
  });

  it('drops the webhook settings from a version 1 database and keeps its webhooks', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'alert-store-')), 'v1.db');
    const v1 = seededStore(CONFIG, path);
    v1.db.exec(`ALTER TABLE webhook_endpoints ADD COLUMN url TEXT NOT NULL DEFAULT 'https://old.example.com';
      ALTER TABLE webhook_endpoints ADD COLUMN secret_ref TEXT;
      ALTER TABLE webhook_endpoints ADD COLUMN timeout_ms INTEGER NOT NULL DEFAULT 10000;
      ALTER TABLE webhook_endpoints ADD COLUMN max_retries INTEGER NOT NULL DEFAULT 3;
      PRAGMA user_version = 1`);
    v1.close();
    const store = new AlertStore(path);
    const columns = store.db.prepare('SELECT name FROM pragma_table_info(?)').all('webhook_endpoints');
    expect(columns).toEqual([{ name: 'id' }, { name: 'name' }, { name: 'enabled' }, { name: 'created_at' }, { name: 'updated_at' }]);
    expect(store.db.prepare('SELECT name, enabled FROM webhook_endpoints').all()).toEqual([{ name: 'grok-bot', enabled: 1 }]);
    expect(store.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 });
    store.close();
  });

  it('never reuses the ID of a removed symbol or rule', () => {
    const store = seededStore(CONFIG);
    const nvda = store.findSymbol('NVDA')?.id ?? 0;
    store.removeSymbol(nvda);
    store.saveSymbol({ symbol: 'TSLA', name: null, market: 'US', currency: 'USD', enabled: true }, 1);
    const tsla = store.findSymbol('TSLA')?.id ?? 0;
    expect(tsla).toBeGreaterThan(nvda);
    const input = { type: 'PRICE' as const, operator: 'GTE' as const, threshold: 1, cooldownSeconds: 0 };
    const first = store.addRule(tsla, 'a', input, 1);
    store.removeRule(tsla, first);
    expect(store.addRule(tsla, 'b', input, 1)).toBeGreaterThan(first);
  });

  it('upgrades a version 3 database to IDs that are never reused, keeping its rows', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'alert-store-')), 'v3.db');
    const v3 = seededStore(CONFIG, path);
    const { monitor } = monitorFor(v3);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1));
    monitor.flushPrices(true);
    v3.db.exec(`PRAGMA foreign_keys = OFF;
      CREATE TABLE plain AS SELECT * FROM instruments; DROP TABLE instruments;
      CREATE TABLE instruments (id INTEGER PRIMARY KEY, provider TEXT NOT NULL DEFAULT 'tossinvest', symbol TEXT NOT NULL,
        name TEXT, market TEXT NOT NULL, currency TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(provider, market, symbol));
      INSERT INTO instruments SELECT * FROM plain; DROP TABLE plain;
      PRAGMA user_version = 3`);
    v3.close();
    const store = new AlertStore(path);
    expect(store.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 });
    const sql = (table: string) =>
      (store.db.prepare('SELECT sql FROM sqlite_schema WHERE name = ?').get(table) as { sql: string }).sql;
    expect(sql('instruments')).toContain('AUTOINCREMENT');
    expect(sql('alert_rules')).toContain('AUTOINCREMENT');
    expect(store.symbols()).toMatchObject([{ symbol: 'NVDA', alerts: 1 }]);
    expect(events(store)).toHaveLength(1);
    expect(store.db.prepare('SELECT count(*) AS n FROM price_history').get()).toEqual({ n: 2 });
    expect(store.db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    store.removeSymbol(store.findSymbol('NVDA')?.id ?? 0);
    store.close();
  });

  it('keeps the price samples of other symbols when one was removed after its trade', () => {
    const store = seededStore([...CONFIG, { symbol: 'AAPL', market: 'US', alerts: [] }]);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(150, 0, 'AAPL'));
    store.removeSymbol(store.findSymbol('NVDA')?.id ?? 0); // serve has not reloaded yet
    monitor.flushPrices(true);
    expect(store.db.prepare('SELECT price FROM price_history').all()).toEqual([{ price: 150 }]);
  });

  it('saves nothing when any write of an alert fails', () => {
    const store = seededStore(CONFIG);
    store.db.exec(`CREATE TRIGGER boom BEFORE INSERT ON webhook_deliveries BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    const { monitor, alerts } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1));
    expect(alerts()).toBe(0);
    expect(events(store)).toEqual([]);
    expect(store.db.prepare('SELECT trigger_count FROM alert_states').all()).toEqual([{ trigger_count: 0 }]);
  });

  it('writes the last price of each second with the summed volume', () => {
    const store = seededStore(CONFIG);
    const { monitor } = monitorFor(store);
    monitor.handle({ ...trade(190, 0), volume: 3 });
    monitor.handle({ ...trade(191, 0.5), volume: 2 });
    monitor.handle({ ...trade(192, 1), volume: 1 });
    monitor.flushPrices(true);
    expect(store.db.prepare('SELECT price, volume FROM price_history ORDER BY recorded_at').all()).toEqual([
      { price: 191, volume: 5 },
      { price: 192, volume: 1 },
    ]);
  });

  it('purges price samples and finished deliveries past retention', () => {
    const store = seededStore(CONFIG);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.flushPrices(true);
    const day = 86_400_000;
    store.purge(Date.parse('2026-11-27T14:30:00Z') + 8 * day, { priceHistoryDays: 7, webhookDeliveryDays: 90 });
    expect(store.db.prepare('SELECT count(*) n FROM price_history').get()).toEqual({ n: 0 });
  });
});
