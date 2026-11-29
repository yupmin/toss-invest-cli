import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { RULE_KINDS, type AlertRule, type Instrument, type Market, type RuleInput, type RuleType } from './domain.js';
import type { Measurement, RuleState } from './rules.js';
import { uuidv7 } from './uuid.js';

const SCHEMA_VERSION = 4;
const PROVIDER = 'tossinvest';

/**
 * AUTOINCREMENT so a removed symbol or rule never hands its ID to a new one:
 * a running serve keys prices and rule state by these IDs.
 */
const instrumentsTable = (name: string) => `
CREATE TABLE ${name} (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 provider TEXT NOT NULL DEFAULT 'tossinvest',
 symbol TEXT NOT NULL,
 name TEXT,
 market TEXT NOT NULL,
 currency TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 UNIQUE(provider, market, symbol)
);`;

const alertRulesTable = (name: string) => `
CREATE TABLE ${name} (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 instrument_id INTEGER NOT NULL REFERENCES instruments(id),
 name TEXT NOT NULL,
 type TEXT NOT NULL,
 operator TEXT NOT NULL CHECK(operator IN ('GTE','LTE')),
 threshold REAL NOT NULL,
 window_seconds INTEGER CHECK(window_seconds > 0),
 cooldown_seconds INTEGER NOT NULL DEFAULT 1800 CHECK(cooldown_seconds >= 0),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);`;

const SCHEMA = `
${instrumentsTable('instruments')}
CREATE TABLE price_history (
 instrument_id INTEGER NOT NULL REFERENCES instruments(id),
 recorded_at INTEGER NOT NULL,
 price REAL NOT NULL CHECK(price > 0),
 volume INTEGER,
 PRIMARY KEY(instrument_id, recorded_at)
) WITHOUT ROWID;
CREATE INDEX idx_price_history_time ON price_history(recorded_at);
${alertRulesTable('alert_rules')}
CREATE INDEX idx_alert_rules_instrument ON alert_rules(instrument_id, enabled);
CREATE TABLE alert_states (
 rule_id INTEGER PRIMARY KEY REFERENCES alert_rules(id),
 condition_met INTEGER NOT NULL DEFAULT 0 CHECK(condition_met IN (0,1)),
 last_value REAL,
 last_evaluated_at INTEGER,
 last_triggered_at INTEGER,
 trigger_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE alert_events (
 id TEXT PRIMARY KEY NOT NULL,
 rule_id INTEGER NOT NULL REFERENCES alert_rules(id),
 instrument_id INTEGER NOT NULL REFERENCES instruments(id),
 event_type TEXT NOT NULL,
 price REAL NOT NULL,
 reference_price REAL,
 change_percent REAL,
 payload TEXT NOT NULL,
 triggered_at INTEGER NOT NULL
);
CREATE INDEX idx_alert_events_instrument ON alert_events(instrument_id, triggered_at DESC);
CREATE TABLE webhook_endpoints (
 id INTEGER PRIMARY KEY,
 name TEXT NOT NULL UNIQUE,
 enabled INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE TABLE webhook_deliveries (
 id INTEGER PRIMARY KEY,
 event_id TEXT NOT NULL REFERENCES alert_events(id),
 endpoint_id INTEGER NOT NULL REFERENCES webhook_endpoints(id),
 status TEXT NOT NULL DEFAULT 'PENDING'
   CHECK(status IN ('PENDING','PROCESSING','RETRY','SUCCESS','FAILED')),
 attempt_count INTEGER NOT NULL DEFAULT 0,
 next_retry_at INTEGER,
 last_attempted_at INTEGER,
 lease_expires_at INTEGER,
 http_status INTEGER,
 error_message TEXT,
 delivered_at INTEGER,
 created_at INTEGER NOT NULL,
 UNIQUE(event_id, endpoint_id)
);
CREATE INDEX idx_webhook_pending ON webhook_deliveries(status,next_retry_at);
`;

/**
 * Steps from each older schema version to the next. A webhook row once held its
 * URL, key variable, timeout and retries. They come from the environment and
 * constants now, so the row only names the webhook that deliveries point at.
 */
const UPGRADES: Record<number, string> = {
  1: 'ALTER TABLE webhook_endpoints DROP COLUMN secret_ref',
  2: `ALTER TABLE webhook_endpoints DROP COLUMN url;
ALTER TABLE webhook_endpoints DROP COLUMN timeout_ms;
ALTER TABLE webhook_endpoints DROP COLUMN max_retries`,
  // Rebuilt with AUTOINCREMENT. Runs with foreign keys off, see migrate().
  3: `${instrumentsTable('instruments_v4')}
INSERT INTO instruments_v4 SELECT id, provider, symbol, name, market, currency, enabled, created_at, updated_at FROM instruments;
DROP TABLE instruments;
ALTER TABLE instruments_v4 RENAME TO instruments;
${alertRulesTable('alert_rules_v4')}
INSERT INTO alert_rules_v4 SELECT id, instrument_id, name, type, operator, threshold, window_seconds, cooldown_seconds,
  enabled, created_at, updated_at FROM alert_rules;
DROP TABLE alert_rules;
ALTER TABLE alert_rules_v4 RENAME TO alert_rules;
CREATE INDEX idx_alert_rules_instrument ON alert_rules(instrument_id, enabled);`,
};

export interface PriceSample {
  instrumentId: number;
  /** Start of the 1-second bucket, UTC epoch milliseconds. */
  recordedAt: number;
  price: number;
  /** Sum of the trade volumes received in the bucket. Frames can be lost, so this is a lower bound. */
  volume: number | undefined;
}

export interface AlertRecord {
  rule: AlertRule;
  instrument: Instrument;
  state: RuleState;
  measurement: Measurement;
  price: number;
  timestamp: number;
}

export interface Delivery {
  id: number;
  eventId: string;
  payload: string;
  attemptCount: number;
  /** The webhook's name. Its URL comes from GROK_BOT_WEBHOOK_URL. */
  webhook: string;
}

export interface SymbolRecord {
  symbol: string;
  name: string | null;
  market: Market;
  currency: string;
  enabled: boolean;
}

export interface SymbolRow extends SymbolRecord {
  id: number;
  /** How many rules the symbol has. */
  alerts: number;
}

export interface RuleRow {
  id: number;
  name: string;
  type: RuleType;
  operator: AlertRule['operator'];
  threshold: number;
  windowSeconds: number | null;
  cooldownSeconds: number;
  enabled: boolean;
  lastTriggeredAt: string | null;
  triggerCount: number;
}

export interface Retention {
  priceHistoryDays: number;
  webhookDeliveryDays: number;
}

/** Rows of these tables hold only TEXT, INTEGER, REAL and NULL. */
type Row = Record<string, string | number | null>;

const num = (value: string | number | null | undefined): number => Number(value);
const optNum = (value: string | number | null | undefined): number | undefined =>
  value === null || value === undefined ? undefined : Number(value);

export class AlertStore {
  readonly db: DatabaseSync;

  constructor(path: string) {
    const created = path !== ':memory:' && !existsSync(path);
    this.db = new DatabaseSync(path);
    if (created) chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
    `);
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version >= SCHEMA_VERSION) return;
    // Rebuilding a referenced table needs foreign keys off, which only applies outside a transaction.
    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      this.transaction(() => {
        // Another process may have migrated the file while this one waited for the lock.
        const { user_version: locked } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
        if (locked >= SCHEMA_VERSION) return;
        if (locked === 0) this.db.exec(SCHEMA);
        else for (let from = locked; from < SCHEMA_VERSION; from++) this.db.exec(UPGRADES[from] ?? '');
        if (this.db.prepare('PRAGMA foreign_key_check').all().length > 0) throw new Error('Migration broke a foreign key');
        this.db.exec(`PRAGMA user_version = ${String(SCHEMA_VERSION)}`);
      });
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
  }

  /** Runs `fn` in one write transaction. Any throw rolls back every write. */
  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Adds the symbol, or updates its name, currency and enabled flag. Returns which. */
  saveSymbol(record: SymbolRecord, now: number): 'added' | 'updated' {
    const existing = this.db
      .prepare('SELECT id FROM instruments WHERE provider = ? AND market = ? AND symbol = ?')
      .get(PROVIDER, record.market, record.symbol);
    this.db
      .prepare(`
        INSERT INTO instruments (provider, symbol, name, market, currency, enabled, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (provider, market, symbol) DO UPDATE SET name = excluded.name,
          currency = excluded.currency, enabled = excluded.enabled, updated_at = excluded.updated_at`)
      .run(PROVIDER, record.symbol, record.name, record.market, record.currency, record.enabled ? 1 : 0, now, now);
    return existing === undefined ? 'added' : 'updated';
  }

  /** Every symbol, enabled or not, with its rule count. */
  symbols(): SymbolRow[] {
    const rows = this.db
      .prepare(`
        SELECT i.id, i.symbol, i.name, i.market, i.currency, i.enabled,
          (SELECT count(*) FROM alert_rules r WHERE r.instrument_id = i.id) AS alerts
        FROM instruments i ORDER BY i.id`)
      .all() as Row[];
    return rows.map((row) => ({
      id: num(row.id),
      symbol: String(row.symbol),
      name: row.name === null ? null : String(row.name),
      market: row.market as Market,
      currency: String(row.currency),
      enabled: row.enabled === 1,
      alerts: num(row.alerts),
    }));
  }

  findSymbol(symbol: string): SymbolRow | undefined {
    return this.symbols().find((row) => row.symbol === symbol);
  }

  /** Deletes the symbol with its rules, rule states, price samples, events and deliveries. */
  removeSymbol(instrumentId: number): void {
    this.transaction(() => {
      this.db
        .prepare(`DELETE FROM webhook_deliveries
          WHERE event_id IN (SELECT id FROM alert_events WHERE instrument_id = ?)`)
        .run(instrumentId);
      this.db.prepare('DELETE FROM alert_events WHERE instrument_id = ?').run(instrumentId);
      this.db
        .prepare('DELETE FROM alert_states WHERE rule_id IN (SELECT id FROM alert_rules WHERE instrument_id = ?)')
        .run(instrumentId);
      this.db.prepare('DELETE FROM alert_rules WHERE instrument_id = ?').run(instrumentId);
      this.db.prepare('DELETE FROM price_history WHERE instrument_id = ?').run(instrumentId);
      this.db.prepare('DELETE FROM instruments WHERE id = ?').run(instrumentId);
    });
  }

  /** Adds a rule the caller has checked with `ruleProblem`. Returns its ID. */
  addRule(instrumentId: number, name: string, input: RuleInput, now: number): number {
    const result = this.db
      .prepare(`
        INSERT INTO alert_rules (instrument_id, name, type, operator, threshold, window_seconds,
          cooldown_seconds, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(instrumentId, name, input.type, input.operator, input.threshold, input.windowSeconds ?? null,
        input.cooldownSeconds, now, now);
    return Number(result.lastInsertRowid);
  }

  /** The rules of one symbol with their trigger history. */
  listRules(instrumentId: number): RuleRow[] {
    const rows = this.db
      .prepare(`
        SELECT r.*, s.last_triggered_at, s.trigger_count FROM alert_rules r
        LEFT JOIN alert_states s ON s.rule_id = r.id WHERE r.instrument_id = ? ORDER BY r.id`)
      .all(instrumentId) as Row[];
    return rows.map((row) => ({
      id: num(row.id),
      name: String(row.name),
      type: row.type as RuleType,
      operator: row.operator as AlertRule['operator'],
      threshold: num(row.threshold),
      windowSeconds: optNum(row.window_seconds) ?? null,
      cooldownSeconds: num(row.cooldown_seconds),
      enabled: row.enabled === 1,
      lastTriggeredAt: row.last_triggered_at === null ? null : new Date(num(row.last_triggered_at)).toISOString(),
      triggerCount: num(row.trigger_count),
    }));
  }

  /** Deletes the rule with its state, events and deliveries. Returns whether the symbol had it. */
  removeRule(instrumentId: number, ruleId: number): boolean {
    return this.transaction(() => {
      const rule = this.db
        .prepare('SELECT 1 FROM alert_rules WHERE id = ? AND instrument_id = ?')
        .get(ruleId, instrumentId);
      if (rule === undefined) return false;
      this.db
        .prepare('DELETE FROM webhook_deliveries WHERE event_id IN (SELECT id FROM alert_events WHERE rule_id = ?)')
        .run(ruleId);
      this.db.prepare('DELETE FROM alert_events WHERE rule_id = ?').run(ruleId);
      this.db.prepare('DELETE FROM alert_states WHERE rule_id = ?').run(ruleId);
      this.db.prepare('DELETE FROM alert_rules WHERE id = ?').run(ruleId);
      return true;
    });
  }

  /** Enables the named webhooks, adding missing rows, and disables the rest. */
  syncWebhooks(names: string[], now: number): void {
    this.transaction(() => {
      const upsert = this.db.prepare(`
        INSERT INTO webhook_endpoints (name, created_at, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (name) DO UPDATE SET enabled = 1, updated_at = excluded.updated_at WHERE enabled = 0`);
      for (const name of names) upsert.run(name, now, now);
      this.db
        .prepare(`UPDATE webhook_endpoints SET enabled = 0, updated_at = ?
          WHERE enabled = 1 AND name NOT IN (SELECT value FROM json_each(?))`)
        .run(now, JSON.stringify(names));
    });
  }

  /** Changes when another connection commits, such as an `alert add-symbol` run. */
  dataVersion(): number {
    return num((this.db.prepare('PRAGMA data_version').get() as Row).data_version);
  }

  instruments(): Instrument[] {
    const rows = this.db
      .prepare('SELECT id, market, symbol, currency FROM instruments WHERE enabled = 1 ORDER BY id')
      .all() as Row[];
    return rows.map((row) => ({
      id: num(row.id),
      market: row.market as Market,
      symbol: String(row.symbol),
      currency: String(row.currency),
    }));
  }

  rules(): AlertRule[] {
    const rows = this.db
      .prepare(`
        SELECT r.* FROM alert_rules r JOIN instruments i ON i.id = r.instrument_id
        WHERE r.enabled = 1 AND i.enabled = 1 ORDER BY r.id`)
      .all() as Row[];
    return rows.map((row) => ({
      id: num(row.id),
      instrumentId: num(row.instrument_id),
      name: String(row.name),
      type: row.type as AlertRule['type'],
      operator: row.operator as AlertRule['operator'],
      threshold: num(row.threshold),
      windowSeconds: optNum(row.window_seconds),
      cooldownSeconds: num(row.cooldown_seconds),
    }));
  }

  /** The cooldown history of each rule. Survives restarts. */
  triggerHistory(): Map<number, { lastTriggeredAt: number | undefined; triggerCount: number }> {
    const rows = this.db.prepare('SELECT rule_id, last_triggered_at, trigger_count FROM alert_states').all() as Row[];
    return new Map(
      rows.map((row) => [
        num(row.rule_id),
        { lastTriggeredAt: optNum(row.last_triggered_at), triggerCount: num(row.trigger_count) },
      ]),
    );
  }

  saveState(ruleId: number, state: RuleState, value: number, at: number): void {
    this.db
      .prepare(`
        INSERT INTO alert_states (rule_id, condition_met, last_value, last_evaluated_at, last_triggered_at, trigger_count)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(rule_id) DO UPDATE SET condition_met = excluded.condition_met, last_value = excluded.last_value,
          last_evaluated_at = excluded.last_evaluated_at, last_triggered_at = excluded.last_triggered_at,
          trigger_count = excluded.trigger_count`)
      .run(ruleId, state.conditionMet ? 1 : 0, value, at, state.lastTriggeredAt ?? null, state.triggerCount);
  }

  /**
   * Saves the rule state, the immutable event and one PENDING delivery per
   * enabled endpoint in one transaction. Returns the event ID.
   */
  recordAlert(alert: AlertRecord, now: number): string {
    const { rule, instrument, measurement } = alert;
    if (rule.instrumentId !== instrument.id) {
      throw new Error(`Rule ${String(rule.id)} does not belong to instrument ${String(instrument.id)}`);
    }
    const id = uuidv7(now);
    const percent = RULE_KINDS[rule.type].percent;
    const changePercent = percent ? round(measurement.value, 4) : null;
    const payload = {
      eventId: id,
      eventType: RULE_KINDS[rule.type].eventType[rule.operator],
      provider: PROVIDER,
      symbol: instrument.symbol,
      market: instrument.market,
      currency: instrument.currency,
      price: alert.price,
      referencePrice: measurement.referencePrice ?? null,
      changePercent,
      windowSeconds: rule.windowSeconds ?? null,
      ruleName: rule.name,
      threshold: rule.threshold,
      timestamp: new Date(alert.timestamp).toISOString(),
    };

    this.transaction(() => {
      this.saveState(rule.id, alert.state, measurement.value, alert.timestamp);
      this.db
        .prepare(`
          INSERT INTO alert_events (id, rule_id, instrument_id, event_type, price, reference_price,
            change_percent, payload, triggered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, rule.id, instrument.id, payload.eventType, alert.price, payload.referencePrice, changePercent,
          JSON.stringify(payload), alert.timestamp);
      this.db
        .prepare(`
          INSERT INTO webhook_deliveries (event_id, endpoint_id, created_at)
          SELECT ?, id, ? FROM webhook_endpoints WHERE enabled = 1`)
        .run(id, now);
    });
    return id;
  }

  /**
   * UPSERTs the last price of each 1-second bucket in one transaction. Skips a
   * symbol removed since its trade, which serve tracks until its next reload.
   */
  writePrices(samples: PriceSample[]): void {
    if (samples.length === 0) return;
    const upsert = this.db.prepare(`
      INSERT INTO price_history (instrument_id, recorded_at, price, volume)
      SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM instruments WHERE id = ?1)
      ON CONFLICT(instrument_id, recorded_at) DO UPDATE SET price = excluded.price, volume = excluded.volume`);
    this.transaction(() => {
      for (const s of samples) upsert.run(s.instrumentId, s.recordedAt, s.price, s.volume ?? null);
    });
  }

  /**
   * Puts PROCESSING deliveries with an expired lease back in line, or fails
   * them when the lost attempt was attempt `maxAttempts`. Returns how many.
   */
  recoverLeases(now: number, maxAttempts: number): number {
    const result = this.db
      .prepare(`
        UPDATE webhook_deliveries
        SET status = CASE WHEN attempt_count >= ? THEN 'FAILED' ELSE 'RETRY' END, lease_expires_at = NULL,
          next_retry_at = CASE WHEN attempt_count >= ? THEN NULL ELSE ? END,
          error_message = 'lease expired before the attempt finished'
        WHERE status = 'PROCESSING' AND lease_expires_at <= ?`)
      .run(maxAttempts, maxAttempts, now, now);
    return Number(result.changes);
  }

  /**
   * Moves due PENDING and RETRY deliveries of enabled webhooks to PROCESSING
   * under a lease of `leaseMs`. A disabled webhook's deliveries wait for it.
   */
  claimDue(now: number, limit: number, leaseMs: number): Delivery[] {
    // One transaction, so an `alert remove-*` cannot delete a claimed event before its payload is read.
    return this.transaction(() => {
      const rows = this.db
        .prepare(`
          UPDATE webhook_deliveries
          SET status = 'PROCESSING', attempt_count = attempt_count + 1, last_attempted_at = ?,
            lease_expires_at = ? + ?
          WHERE id IN (
            SELECT d.id FROM webhook_deliveries d JOIN webhook_endpoints w ON w.id = d.endpoint_id
            WHERE w.enabled = 1 AND (d.status = 'PENDING' OR (d.status = 'RETRY' AND d.next_retry_at <= ?))
            ORDER BY d.id LIMIT ?)
          RETURNING id, event_id, endpoint_id, attempt_count`)
        .all(now, now, leaseMs, now, limit) as Row[];
      const event = this.db.prepare('SELECT payload FROM alert_events WHERE id = ?');
      const webhook = this.db.prepare('SELECT name FROM webhook_endpoints WHERE id = ?');
      return rows.map((row) => ({
        id: num(row.id),
        eventId: String(row.event_id),
        payload: String((event.get(String(row.event_id)) as Row).payload),
        attemptCount: num(row.attempt_count),
        webhook: String((webhook.get(num(row.endpoint_id)) as Row).name),
      }));
    });
  }

  finishDelivery(
    id: number,
    result:
      | { status: 'SUCCESS'; httpStatus: number; at: number }
      | { status: 'RETRY'; httpStatus: number | undefined; error: string; nextRetryAt: number }
      | { status: 'FAILED'; httpStatus: number | undefined; error: string },
  ): void {
    const fields = {
      http_status: result.httpStatus ?? null,
      error_message: result.status === 'SUCCESS' ? null : result.error.slice(0, 500),
      next_retry_at: result.status === 'RETRY' ? result.nextRetryAt : null,
      delivered_at: result.status === 'SUCCESS' ? result.at : null,
    };
    this.db
      .prepare(`
        UPDATE webhook_deliveries SET status = ?, lease_expires_at = NULL, http_status = ?, error_message = ?,
          next_retry_at = ?, delivered_at = ? WHERE id = ? AND status = 'PROCESSING'`)
      .run(result.status, fields.http_status, fields.error_message, fields.next_retry_at, fields.delivered_at, id);
  }

  /** Deletes price samples and finished deliveries past their retention. Events are kept. */
  purge(now: number, retention: Retention): void {
    const day = 86_400_000;
    this.transaction(() => {
      this.db.prepare('DELETE FROM price_history WHERE recorded_at < ?').run(now - retention.priceHistoryDays * day);
      this.db
        .prepare(`DELETE FROM webhook_deliveries WHERE status IN ('SUCCESS','FAILED') AND created_at < ?`)
        .run(now - retention.webhookDeliveryDays * day);
    });
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
