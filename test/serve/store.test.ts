import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AlertStore } from '../../src/serve/store.js';
import { events, monitorFor, nvda, seededStore, trade } from './support.js';

const CONFIG = nvda({ type: 'PRICE', operator: 'GTE', threshold: 195 });

describe('AlertStore', () => {
  it('updates an added symbol in place and leaves its rules', () => {
    const store = seededStore(CONFIG);
    const result = store.saveSymbol({ symbol: 'NVDA', name: 'NVIDIA', market: 'US', currency: 'USD', enabled: false });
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
    store.removeSymbol(store.findSymbol('NVDA')?.id ?? 0);
    for (const table of ['instruments', 'alert_rules', 'alert_states', 'alert_events', 'webhook_deliveries']) {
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
    store.syncWebhooks(['other']);
    expect(webhooks()).toEqual([{ name: 'grok-bot', enabled: 0 }, { name: 'other', enabled: 1 }]);
    store.syncWebhooks(['grok-bot']);
    expect(webhooks()).toEqual([{ name: 'grok-bot', enabled: 1 }, { name: 'other', enabled: 0 }]);
  });

  it('sees commits from another connection in the data version', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'alert-store-')), 'shared.db');
    const serve = seededStore(CONFIG, path);
    const cli = new AlertStore(path);
    const before = serve.dataVersion();
    serve.syncWebhooks([]);
    expect(serve.dataVersion()).toBe(before);
    cli.saveSymbol({ symbol: 'AAPL', name: null, market: 'US', currency: 'USD', enabled: true });
    expect(serve.dataVersion()).not.toBe(before);
    cli.close();
    serve.close();
  });

  it('never reuses the ID of a removed symbol or rule', () => {
    const store = seededStore(CONFIG);
    const nvda = store.findSymbol('NVDA')?.id ?? 0;
    store.removeSymbol(nvda);
    store.saveSymbol({ symbol: 'TSLA', name: null, market: 'US', currency: 'USD', enabled: true });
    const tsla = store.findSymbol('TSLA')?.id ?? 0;
    expect(tsla).toBeGreaterThan(nvda);
    const input = { type: 'PRICE' as const, operator: 'GTE' as const, threshold: 1, cooldownSeconds: 0 };
    const first = store.addRule(tsla, 'a', input);
    store.removeRule(tsla, first);
    expect(store.addRule(tsla, 'b', input)).toBeGreaterThan(first);
  });

  it('upgrades a version 4 database to the kept columns, keeping its rows', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'alert-store-')), 'v4.db');
    const v4 = new DatabaseSync(path);
    v4.exec(`${V4_SCHEMA}
      INSERT INTO instruments VALUES (7, 'tossinvest', 'NVDA', 'NVIDIA', 'US', 'USD', 1, 1, 1);
      UPDATE sqlite_sequence SET seq = 9 WHERE name = 'instruments';
      INSERT INTO price_history VALUES (7, 1000, 190, 3);
      INSERT INTO alert_rules VALUES (3, 7, 'NVDA PRICE GTE 195', 'PRICE', 'GTE', 195, NULL, 1800, 1, 1, 1);
      INSERT INTO alert_rules VALUES (4, 7, 'NVDA PRICE LTE 180', 'PRICE', 'LTE', 180, NULL, 1800, 1, 1, 1);
      INSERT INTO alert_states VALUES (3, 1, 196, 2000, 2000, 1);
      INSERT INTO alert_states VALUES (4, 0, 196, 2000, NULL, 0);
      INSERT INTO alert_events VALUES ('e1', 3, 7, 'PRICE_CROSS_ABOVE', 196, NULL, NULL, '{"eventId":"e1"}', 2000);
      INSERT INTO webhook_endpoints VALUES (1, 'grok-bot', 1, 1, 1);
      INSERT INTO webhook_deliveries VALUES (1, 'e1', 1, 'RETRY', 1, 5000, 2000, NULL, 503, 'HTTP 503', NULL, 2000);
      PRAGMA user_version = 4`);
    v4.close();

    const store = new AlertStore(path);
    expect(store.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 5 });
    expect(store.db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name = 'price_history'").get()).toEqual({ n: 0 });
    expect(store.symbols()).toEqual([
      { id: 7, symbol: 'NVDA', name: 'NVIDIA', market: 'US', currency: 'USD', enabled: true, alerts: 2 },
    ]);
    expect(store.listRules(7).map((r) => [r.id, r.triggerCount, r.lastTriggeredAt])).toEqual([
      [3, 1, '1970-01-01T00:00:02.000Z'],
      [4, 0, null],
    ]);
    expect(store.claimDue(5000, 10, 1000)).toEqual([{ id: 1, eventId: 'e1', payload: '{"eventId":"e1"}', attemptCount: 2, webhook: 'grok-bot' }]);
    store.saveSymbol({ symbol: 'TSLA', name: null, market: 'US', currency: 'USD', enabled: true });
    expect(store.findSymbol('TSLA')?.id).toBe(10);
    expect(store.db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    store.close();
  });

  it('saves nothing when any write of an alert fails', () => {
    const store = seededStore(CONFIG);
    store.db.exec(`CREATE TRIGGER boom BEFORE INSERT ON webhook_deliveries BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    const { monitor, alerts } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1));
    expect(alerts()).toBe(0);
    expect(events(store)).toEqual([]);
    expect(store.db.prepare('SELECT count(*) n FROM alert_states').get()).toEqual({ n: 0 });
  });

  it('purges finished deliveries past retention and keeps the rest', () => {
    const store = seededStore(CONFIG);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1));
    monitor.handle(trade(194, 2));
    monitor.handle(trade(196, 1802));
    const [first] = store.claimDue(Date.now(), 1, 1000);
    store.finishDelivery(first?.id ?? 0, { status: 'SUCCESS' });
    store.purge(Date.now() + 91 * 86_400_000, 90);
    expect(store.db.prepare('SELECT status FROM webhook_deliveries').all()).toEqual([{ status: 'PENDING' }]);
  });
});

/** The version 4 schema, which also kept the price history, timestamps and copies of the payload fields. */
const V4_SCHEMA = `
CREATE TABLE instruments (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL DEFAULT 'tossinvest',
 symbol TEXT NOT NULL, name TEXT, market TEXT NOT NULL, currency TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(provider, market, symbol));
CREATE TABLE price_history (instrument_id INTEGER NOT NULL REFERENCES instruments(id), recorded_at INTEGER NOT NULL,
 price REAL NOT NULL, volume INTEGER, PRIMARY KEY(instrument_id, recorded_at)) WITHOUT ROWID;
CREATE INDEX idx_price_history_time ON price_history(recorded_at);
CREATE TABLE alert_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, instrument_id INTEGER NOT NULL REFERENCES instruments(id),
 name TEXT NOT NULL, type TEXT NOT NULL, operator TEXT NOT NULL, threshold REAL NOT NULL, window_seconds INTEGER,
 cooldown_seconds INTEGER NOT NULL DEFAULT 1800, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL);
CREATE INDEX idx_alert_rules_instrument ON alert_rules(instrument_id, enabled);
CREATE TABLE alert_states (rule_id INTEGER PRIMARY KEY REFERENCES alert_rules(id), condition_met INTEGER NOT NULL DEFAULT 0,
 last_value REAL, last_evaluated_at INTEGER, last_triggered_at INTEGER, trigger_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE alert_events (id TEXT PRIMARY KEY NOT NULL, rule_id INTEGER NOT NULL REFERENCES alert_rules(id),
 instrument_id INTEGER NOT NULL REFERENCES instruments(id), event_type TEXT NOT NULL, price REAL NOT NULL,
 reference_price REAL, change_percent REAL, payload TEXT NOT NULL, triggered_at INTEGER NOT NULL);
CREATE INDEX idx_alert_events_instrument ON alert_events(instrument_id, triggered_at DESC);
CREATE TABLE webhook_endpoints (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE webhook_deliveries (id INTEGER PRIMARY KEY, event_id TEXT NOT NULL REFERENCES alert_events(id),
 endpoint_id INTEGER NOT NULL REFERENCES webhook_endpoints(id), status TEXT NOT NULL DEFAULT 'PENDING',
 attempt_count INTEGER NOT NULL DEFAULT 0, next_retry_at INTEGER, last_attempted_at INTEGER, lease_expires_at INTEGER,
 http_status INTEGER, error_message TEXT, delivered_at INTEGER, created_at INTEGER NOT NULL, UNIQUE(event_id, endpoint_id));
CREATE INDEX idx_webhook_pending ON webhook_deliveries(status, next_retry_at);`;
