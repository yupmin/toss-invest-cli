import { MAX_WINDOW_SECONDS, RULE_KINDS, tradingDay, type AlertRule, type Instrument, type PriceEvent } from './domain.js';
import type { Logger } from './log.js';
import { initialState, measure, step, type MarketView, type PricePoint, type RuleState } from './rules.js';
import type { AlertStore, PriceSample } from './store.js';

/** Reference prices from the REST snapshot for the trading day of `day`. */
export interface DailyReference {
  day: string;
  previousClose: number | undefined;
  dayHigh: number | undefined;
}

export type ReferenceLoader = (instrument: Instrument, day: string) => Promise<DailyReference>;

const WINDOW_MS = MAX_WINDOW_SECONDS * 1000;

/** How long after a failed reference load the next trade tries again. */
const REFERENCE_RETRY_MS = 60_000;

interface Tracked {
  instrument: Instrument;
  rules: { rule: AlertRule; state: RuleState }[];
  window: PriceWindow;
  last: (PricePoint & { volume: number | undefined }) | undefined;
  day: string | undefined;
  reference: DailyReference | undefined;
  /** Set after a failed reference load: when to load again. */
  retryReferenceAt: number | undefined;
  /** The current 1-second bucket, not yet written. */
  bucket: PriceSample | undefined;
}

export interface MonitorDeps {
  store: AlertStore;
  loadReference: ReferenceLoader;
  log: Logger;
  now: () => number;
  /** Called after an alert is committed, to wake the outbox worker. */
  onAlert: () => void;
}

/**
 * Keeps the latest prices in memory, evaluates every rule on each valid trade
 * and writes 1-second price samples in batches.
 */
export class Monitor {
  private readonly tracked = new Map<string, Tracked>();
  private pending: PriceSample[] = [];

  constructor(private readonly deps: MonitorDeps) {
    this.reload();
  }

  /**
   * Reads the enabled symbols and rules again. Kept symbols keep their prices
   * and kept rules their state. A dropped symbol loses its open bucket, since
   * its row may be gone.
   */
  reload(): void {
    const history = this.deps.store.triggerHistory();
    const rules = this.deps.store.rules();
    const instruments = this.deps.store.instruments();
    // Removed and added again gives the symbol a new ID: it starts over.
    const ids = new Set(instruments.map((i) => i.id));
    for (const [k, t] of this.tracked) {
      if (ids.has(t.instrument.id)) continue;
      this.pending = this.pending.filter((sample) => sample.instrumentId !== t.instrument.id);
      this.tracked.delete(k);
    }
    for (const instrument of instruments) {
      const k = key(instrument.market, instrument.symbol);
      const kept = this.tracked.get(k);
      const states = new Map(kept?.rules.map((entry) => [entry.rule.id, entry.state]));
      const entries = rules
        .filter((rule) => rule.instrumentId === instrument.id)
        .map((rule) => ({ rule, state: states.get(rule.id) ?? initialState(history.get(rule.id)) }));
      if (kept !== undefined) {
        kept.instrument = instrument;
        kept.rules = entries;
        continue;
      }
      this.tracked.set(k, {
        instrument,
        rules: entries,
        window: new PriceWindow(),
        last: undefined,
        day: undefined,
        reference: undefined,
        retryReferenceAt: undefined,
        bucket: undefined,
      });
    }
  }

  instruments(): Instrument[] {
    return [...this.tracked.values()].map((t) => t.instrument);
  }

  /**
   * Call after each (re)subscription. Unprimes every rule, so the first price
   * only records the current condition and a gap never looks like a crossing,
   * then reloads the daily references.
   */
  async resync(): Promise<void> {
    const now = this.deps.now();
    await Promise.all(
      [...this.tracked.values()].map((t) => {
        unprime(t);
        return this.refreshReference(t, tradingDay(t.instrument.market, now));
      }),
    );
  }

  private async refreshReference(t: Tracked, day: string): Promise<void> {
    try {
      const reference = await this.deps.loadReference(t.instrument, day);
      if (t.day !== undefined && t.day !== reference.day) return;
      const liveHigh = t.reference?.day === reference.day ? t.reference.dayHigh : undefined;
      t.reference = { ...reference, dayHigh: maxDefined(reference.dayHigh, liveHigh) };
      t.retryReferenceAt = undefined;
      // A new reference moves the measured value without any trade, which must not look like a crossing.
      unprime(t, true);
    } catch (error) {
      t.retryReferenceAt = this.deps.now() + REFERENCE_RETRY_MS;
      this.deps.log.warn('reference load failed', { symbol: t.instrument.symbol, error: String(error) });
    }
  }

  /** Drops invalid, out-of-order and duplicate trades. Returns whether the trade was used. */
  handle(event: PriceEvent): boolean {
    const t = this.tracked.get(key(event.market, event.symbol));
    if (t === undefined) return false;
    if (!Number.isFinite(event.price) || event.price <= 0 || !Number.isFinite(event.timestamp)) {
      this.deps.log.warn('invalid trade dropped', { symbol: event.symbol, price: event.price });
      return false;
    }
    const last = t.last;
    if (last !== undefined) {
      if (event.timestamp < last.timestamp) return false;
      if (event.timestamp === last.timestamp && event.price === last.price && event.volume === last.volume) {
        return false;
      }
    }

    const day = this.rollDay(t, event.timestamp);
    if (t.retryReferenceAt !== undefined && this.deps.now() >= t.retryReferenceAt) {
      t.retryReferenceAt = undefined;
      void this.refreshReference(t, day);
    }
    t.last = { price: event.price, timestamp: event.timestamp, volume: event.volume };
    t.window.push({ price: event.price, timestamp: event.timestamp });
    if (t.reference !== undefined) t.reference.dayHigh = maxDefined(t.reference.dayHigh, event.price);
    this.sample(t, event);
    this.evaluate(t, t.last);
    return true;
  }

  /**
   * Moves to the trade's trading day. A reference for another day is stale,
   * also one loaded at startup outside the session: estimate it from the last
   * trade and reload. Returns the day.
   */
  private rollDay(t: Tracked, timestamp: number): string {
    const day = tradingDay(t.instrument.market, timestamp);
    if (t.day === day) return day;
    t.day = day;
    if (t.reference?.day === day) return day;
    // t.last is set only after the first trade's day, so it is the close of the previous day here.
    t.reference = { day, previousClose: t.last?.price, dayHigh: undefined };
    unprime(t);
    void this.refreshReference(t, day);
    return day;
  }

  private evaluate(t: Tracked, last: PricePoint): void {
    const view: MarketView = {
      last,
      priceAtOrBefore: (timestamp) => t.window.atOrBefore(timestamp),
      previousClose: t.reference?.previousClose,
      dayHigh: t.reference?.dayHigh,
    };
    for (const entry of t.rules) {
      const measurement = measure(entry.rule, view);
      if (measurement === undefined) continue;
      const { outcome, state } = step(entry.rule, entry.state, measurement.value, last.timestamp);
      if (outcome === 'fire') {
        try {
          const eventId = this.deps.store.recordAlert(
            { rule: entry.rule, instrument: t.instrument, state, measurement, price: last.price, timestamp: last.timestamp },
            this.deps.now(),
          );
          entry.state = state;
          this.deps.log.info('alert', { eventId, rule: entry.rule.name, price: last.price, value: measurement.value });
          this.deps.onAlert();
        } catch (error) {
          this.deps.log.error('alert not recorded', { rule: entry.rule.name, error: String(error) });
        }
        continue;
      }
      entry.state = state;
      if (outcome !== 'hold') {
        try {
          this.deps.store.saveState(entry.rule.id, state, measurement.value, last.timestamp);
        } catch (error) {
          // The state in memory stays right. Only its copy for display is behind.
          this.deps.log.error('rule state not saved', { rule: entry.rule.name, error: String(error) });
        }
      }
      if (outcome === 'suppress') this.deps.log.info('crossing within cooldown dropped', { rule: entry.rule.name });
    }
  }

  private sample(t: Tracked, event: PriceEvent): void {
    const recordedAt = Math.floor(event.timestamp / 1000) * 1000;
    const bucket = t.bucket;
    if (bucket?.recordedAt === recordedAt) {
      bucket.price = event.price;
      if (event.volume !== undefined) bucket.volume = (bucket.volume ?? 0) + event.volume;
      return;
    }
    if (bucket !== undefined) this.pending.push(bucket);
    t.bucket = { instrumentId: t.instrument.id, recordedAt, price: event.price, volume: event.volume };
  }

  /** Writes closed buckets. With `all`, also the open ones, for shutdown. */
  flushPrices(all = false): void {
    if (all) {
      for (const t of this.tracked.values()) {
        if (t.bucket !== undefined) this.pending.push(t.bucket);
        t.bucket = undefined;
      }
    }
    const samples = this.pending;
    this.pending = [];
    try {
      this.deps.store.writePrices(samples);
    } catch (error) {
      this.deps.log.error('price samples not written', { count: samples.length, error: String(error) });
    }
  }
}

/**
 * Trades of the last hour in time order, plus the newest trade older than
 * that, so a 60-minute window still finds its reference price.
 */
export class PriceWindow {
  private points: PricePoint[] = [];
  private head = 0;

  push(point: PricePoint): void {
    this.points.push(point);
    const cutoff = point.timestamp - WINDOW_MS;
    while (this.head + 1 < this.points.length && (this.points[this.head + 1]?.timestamp ?? Infinity) <= cutoff) {
      this.head++;
    }
    if (this.head > 1024 && this.head * 2 > this.points.length) {
      this.points = this.points.slice(this.head);
      this.head = 0;
    }
  }

  /** Binary search for the latest point at or before `timestamp`. */
  atOrBefore(timestamp: number): PricePoint | undefined {
    let low = this.head;
    let high = this.points.length - 1;
    let found: PricePoint | undefined;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const point = this.points[mid];
      if (point === undefined) break;
      if (point.timestamp <= timestamp) {
        found = point;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found;
  }
}

/** The next evaluation of these rules only records the condition. */
/** Unprimes every rule of the symbol, or with `referenceOnly` only the rules measured against the daily reference. */
function unprime(t: Tracked, referenceOnly = false): void {
  for (const entry of t.rules) {
    if (!referenceOnly || RULE_KINDS[entry.rule.type].reference) entry.state = { ...entry.state, primed: false };
  }
}

function key(market: string, symbol: string): string {
  return `${market}:${symbol}`;
}

function maxDefined(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}
