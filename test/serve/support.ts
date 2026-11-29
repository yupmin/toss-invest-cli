import { DEFAULT_COOLDOWN_SECONDS, defaultRuleName, type Market, type RuleInput } from '../../src/serve/domain.js';
import type { Logger } from '../../src/serve/log.js';
import { Monitor, type DailyReference } from '../../src/serve/monitor.js';
import { AlertStore } from '../../src/serve/store.js';

export const silentLog: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

export interface Seed {
  symbol: string;
  market: Market;
  alerts: (Omit<RuleInput, 'cooldownSeconds'> & { cooldownSeconds?: number })[];
}

/** NVDA on the US market with `alerts`. */
export const nvda = (...alerts: Seed['alerts']): Seed[] => [{ symbol: 'NVDA', market: 'US', alerts }];

/** A store with the symbols, their rules and an enabled grok-bot webhook, as `alert` commands add them. */
export function seededStore(seeds: Seed[], path = ':memory:'): AlertStore {
  const store = new AlertStore(path);
  for (const seed of seeds) {
    const currency = seed.market === 'US' ? 'USD' : 'KRW';
    store.saveSymbol({ symbol: seed.symbol, name: null, market: seed.market, currency, enabled: true });
    const id = store.findSymbol(seed.symbol)?.id ?? 0;
    for (const alert of seed.alerts) {
      const input = { cooldownSeconds: DEFAULT_COOLDOWN_SECONDS, ...alert };
      store.addRule(id, defaultRuleName(seed.symbol, input), input);
    }
  }
  store.syncWebhooks(['grok-bot']);
  return store;
}

export function monitorFor(store: AlertStore, reference: Partial<DailyReference> = {}) {
  let alerts = 0;
  const monitor = new Monitor({
    store,
    log: silentLog,
    now: () => T0,
    loadReference: (_instrument, day) =>
      Promise.resolve({ day, previousClose: undefined, dayHigh: undefined, ...reference }),
    onAlert: () => { alerts++; },
  });
  return { monitor, alerts: () => alerts };
}

/** The recorded events in insertion order, with the event type and price read from the payload. */
export function events(store: AlertStore): { event_type: string; price: number; payload: string }[] {
  return store.db
    .prepare(`SELECT payload ->> '$.eventType' AS event_type, payload ->> '$.price' AS price, payload
      FROM alert_events ORDER BY rowid`)
    .all() as never;
}

/** 2026-11-27 14:30:00Z, during the US session. */
export const T0 = Date.parse('2026-11-27T14:30:00Z');

export function trade(price: number, atSeconds: number, symbol = 'NVDA', volume = 1) {
  return { market: 'US' as const, symbol, currency: 'USD', price, volume, timestamp: T0 + atSeconds * 1000 };
}
