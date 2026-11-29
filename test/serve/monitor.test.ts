import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Monitor, PriceWindow, type DailyReference } from '../../src/serve/monitor.js';
import { AlertStore } from '../../src/serve/store.js';
import { events, monitorFor, nvda, seededStore, silentLog, trade, type Seed } from './support.js';

const PRICE_RULES = nvda(
  { type: 'PRICE', operator: 'GTE', threshold: 195, cooldownSeconds: 1800 },
  { type: 'PRICE', operator: 'LTE', threshold: 180, cooldownSeconds: 1800 },
);

describe('price crossings', () => {
  it('does not alert on the first price, even past the threshold', () => {
    const store = seededStore(PRICE_RULES);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(200, 0));
    monitor.handle(trade(201, 1));
    expect(events(store)).toEqual([]);
  });

  it('alerts once per upward and once per downward crossing, and not while the condition holds', () => {
    const store = seededStore(PRICE_RULES);
    const { monitor, alerts } = monitorFor(store);
    for (const [i, price] of [190, 196, 197, 199, 185, 179, 178, 175].entries()) monitor.handle(trade(price, i));
    expect(events(store).map((e) => [e.event_type, e.price])).toEqual([
      ['PRICE_CROSS_ABOVE', 196],
      ['PRICE_CROSS_BELOW', 179],
    ]);
    expect(alerts()).toBe(2);
  });

  it('queues one delivery per enabled webhook with the payload contract', () => {
    const store = seededStore(PRICE_RULES);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1));
    const [event] = events(store);
    expect(JSON.parse(event?.payload ?? '{}')).toMatchObject({
      eventType: 'PRICE_CROSS_ABOVE',
      provider: 'tossinvest',
      symbol: 'NVDA',
      market: 'US',
      currency: 'USD',
      price: 196,
      referencePrice: null,
      changePercent: null,
      timestamp: '2026-11-27T14:30:01.000Z',
    });
    expect(store.db.prepare("SELECT count(*) n FROM webhook_deliveries WHERE status = 'PENDING'").get()).toEqual({ n: 1 });
  });

  it('drops a crossing inside the cooldown and does not fire when the cooldown merely ends', () => {
    const store = seededStore(PRICE_RULES);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 10)); // fires
    monitor.handle(trade(194, 20));
    monitor.handle(trade(196, 30)); // inside cooldown: dropped
    monitor.handle(trade(197, 2000)); // cooldown over, condition still true: no alert
    monitor.handle(trade(194, 2010));
    monitor.handle(trade(196, 2020)); // crosses again after the cooldown: fires
    expect(events(store).map((e) => e.price)).toEqual([196, 196]);
  });

  it('re-primes after a reconnect so a gap never looks like a crossing', async () => {
    const store = seededStore(PRICE_RULES);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    await monitor.resync();
    monitor.handle(trade(200, 60));
    expect(events(store)).toEqual([]);
  });

  it('drops out-of-order, duplicate and non-positive trades', () => {
    const store = seededStore(PRICE_RULES);
    const { monitor } = monitorFor(store);
    expect(monitor.handle(trade(190, 10))).toBe(true);
    expect(monitor.handle(trade(196, 5))).toBe(false);
    expect(monitor.handle(trade(190, 10))).toBe(false);
    expect(monitor.handle(trade(0, 11))).toBe(false);
    expect(monitor.handle(trade(Number.NaN, 12))).toBe(false);
    expect(events(store)).toEqual([]);
  });
});

describe('percent change rules', () => {
  const WINDOW_RULES = nvda({ type: 'PERCENT_CHANGE', operator: 'LTE', threshold: -2, windowSeconds: 300 });

  it('skips the rule until a price at least one window old exists', () => {
    const store = seededStore(WINDOW_RULES);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(100, 0));
    monitor.handle(trade(100, 100));
    monitor.handle(trade(90, 200)); // -10% but no price at or before t-300: skipped, not primed
    monitor.handle(trade(100, 301)); // reference 100 @0: 0%, primes
    monitor.handle(trade(97, 400)); // reference 100 @100: -3%, fires
    expect(events(store).map((e) => [e.event_type, e.price])).toEqual([['PRICE_DROP', 97]]);
    expect(JSON.parse(events(store)[0]?.payload ?? '{}')).toMatchObject({
      referencePrice: 100,
      changePercent: -3,
      windowSeconds: 300,
    });
  });

  it('skips the rule when the reference price is older than two windows', () => {
    const store = seededStore(WINDOW_RULES);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(100, 0));
    monitor.handle(trade(100, 301));
    monitor.handle(trade(90, 1000)); // latest price at or before t-300 is @301, older than t-600
    expect(events(store)).toEqual([]);
  });
});

describe('daily references', () => {
  it('measures DAILY_CHANGE from the previous close and TRAILING_DROP from the day high', async () => {
    const store = seededStore(nvda(
      { type: 'DAILY_CHANGE', operator: 'GTE', threshold: 3 },
      { type: 'TRAILING_DROP', operator: 'LTE', threshold: -3 },
    ));
    const { monitor } = monitorFor(store, { previousClose: 100, dayHigh: 101 });
    await monitor.resync();
    monitor.handle(trade(101, 0));
    monitor.handle(trade(104, 1)); // +4% from the close
    monitor.handle(trade(110, 2)); // new day high 110
    monitor.handle(trade(106, 3)); // -3.6% from 110
    expect(events(store).map((e) => [e.event_type, e.price])).toEqual([
      ['DAILY_SURGE', 104],
      ['TRAILING_DROP', 106],
    ]);
  });

  const DAILY_KR: Seed[] = [{ symbol: '005930', market: 'KR', alerts: [{ type: 'DAILY_CHANGE', operator: 'GTE', threshold: 3 }] }];
  const kr = (price: number, iso: string) =>
    ({ market: 'KR' as const, symbol: '005930', currency: 'KRW', price, volume: 1, timestamp: Date.parse(iso) });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function krMonitor(store: AlertStore, now: string, load: (day: string) => Promise<DailyReference>) {
    const days: string[] = [];
    const monitor = new Monitor({
      store,
      log: silentLog,
      now: () => Date.parse(now),
      onAlert: () => undefined,
      loadReference: (_instrument, day) => { days.push(day); return load(day); },
    });
    return { monitor, days };
  }

  it('does not alert when the official close replaces the estimate after a day roll', async () => {
    const store = seededStore(DAILY_KR);
    const closes = [72_000, 70_000];
    const { monitor } = krMonitor(store, '2026-11-24T10:00:00+09:00', (day) =>
      Promise.resolve({ day, previousClose: closes.shift(), dayHigh: undefined }));
    await monitor.resync();
    monitor.handle(kr(72_000, '2026-11-24T19:59:00+09:00')); // after-market close
    monitor.handle(kr(72_000, '2026-11-25T08:00:01+09:00')); // primes at 0% against the estimate
    await settle(); // the KRX close, 70,000, arrives
    monitor.handle(kr(72_100, '2026-11-25T08:00:02+09:00')); // +3% from 70,000, but no trade crossed
    monitor.handle(kr(72_200, '2026-11-25T08:00:03+09:00'));
    expect(events(store)).toEqual([]);
  });

  it('reloads a reference that was loaded for the day before the first trade', async () => {
    const store = seededStore(DAILY_KR);
    const { monitor, days } = krMonitor(store, '2026-11-24T21:00:00+09:00', (day) =>
      Promise.resolve({ day, previousClose: day === '2026-11-24' ? 60_000 : 61_000, dayHigh: undefined }));
    await monitor.resync();
    monitor.handle(kr(61_000, '2026-11-25T09:00:00+09:00'));
    await settle();
    monitor.handle(kr(62_500, '2026-11-25T09:00:01+09:00')); // +4.2% from Monday, +2.5% from Tuesday
    expect(days).toEqual(['2026-11-24', '2026-11-25']);
    expect(events(store)).toEqual([]);
  });

  it('tries a failed reference load again a minute later', async () => {
    const store = seededStore(DAILY_KR);
    let fail = true;
    let clock = Date.parse('2026-11-25T09:00:00+09:00');
    const monitor = new Monitor({
      store,
      log: silentLog,
      now: () => clock,
      onAlert: () => undefined,
      loadReference: (_instrument, day) =>
        fail ? Promise.reject(new Error('503')) : Promise.resolve({ day, previousClose: 60_000, dayHigh: undefined }),
    });
    await monitor.resync();
    fail = false;
    monitor.handle(kr(60_000, '2026-11-25T09:00:01+09:00'));
    clock += 60_000;
    monitor.handle(kr(60_100, '2026-11-25T09:01:01+09:00'));
    await settle();
    monitor.handle(kr(61_000, '2026-11-25T09:01:02+09:00')); // primes at +1.7%
    monitor.handle(kr(62_000, '2026-11-25T09:01:03+09:00')); // +3.3%
    expect(events(store).map((e) => e.event_type)).toEqual(['DAILY_SURGE']);
  });
});

describe('restart', () => {
  let dir: string | undefined;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('keeps rules, events and the cooldown across restarts', () => {
    dir = mkdtempSync(join(tmpdir(), 'serve-'));
    const path = join(dir, 'alerts.db');
    const first = seededStore(PRICE_RULES, path);
    const run1 = monitorFor(first);
    run1.monitor.handle(trade(190, 0));
    run1.monitor.handle(trade(196, 1));
    first.close();

    const second = new AlertStore(path);
    expect(second.rules()).toHaveLength(2);
    const run2 = monitorFor(second);
    run2.monitor.handle(trade(190, 100));
    run2.monitor.handle(trade(196, 101)); // still inside the 1800s cooldown from before the restart
    expect(events(second)).toHaveLength(1);
    second.close();
  });
});

describe('reload', () => {
  it('picks up added and removed symbols and rules, keeping the state of the rest', () => {
    const store = seededStore(PRICE_RULES);
    const { monitor } = monitorFor(store);
    monitor.handle(trade(190, 0));
    monitor.handle(trade(196, 1)); // fires GTE 195
    monitor.reload();
    expect(monitor.instruments().map((i) => i.symbol)).toEqual(['NVDA']);

    store.saveSymbol({ symbol: 'AAPL', name: null, market: 'US', currency: 'USD', enabled: true }, 1);
    store.addRule(1, 'NVDA PRICE GTE 198', { type: 'PRICE', operator: 'GTE', threshold: 198, cooldownSeconds: 0 }, 1);
    monitor.reload();
    expect(monitor.instruments().map((i) => i.symbol)).toEqual(['NVDA', 'AAPL']);
    monitor.handle(trade(197, 2)); // primes the new rule; GTE 195 stays in cooldown
    monitor.handle(trade(199, 3)); // the new rule fires
    expect(events(store).map((e) => [e.event_type, e.price])).toEqual([['PRICE_CROSS_ABOVE', 196], ['PRICE_CROSS_ABOVE', 199]]);
    expect(monitor.handle(trade(150, 4, 'AAPL'))).toBe(true);

    store.removeSymbol(2);
    monitor.reload();
    expect(monitor.instruments().map((i) => i.symbol)).toEqual(['NVDA']);
    expect(monitor.handle(trade(151, 5, 'AAPL'))).toBe(false);
    monitor.flushPrices(true); // the removed symbol's open bucket is not written
    expect(store.db.prepare('SELECT DISTINCT instrument_id FROM price_history').all()).toEqual([{ instrument_id: 1 }]);
  });
});

describe('PriceWindow', () => {
  it('keeps one point older than an hour so a 60-minute window finds its reference', () => {
    const window = new PriceWindow();
    window.push({ price: 1, timestamp: 0 });
    window.push({ price: 2, timestamp: 1_000_000 });
    window.push({ price: 3, timestamp: 5_000_000 });
    expect(window.atOrBefore(5_000_000 - 3_600_000)).toEqual({ price: 2, timestamp: 1_000_000 });
    expect(window.atOrBefore(500)).toBeUndefined();
  });
});
