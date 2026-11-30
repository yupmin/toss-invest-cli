export const MARKETS = ['US', 'KR'] as const;
export type Market = (typeof MARKETS)[number];

/** The calendar of each market. A trading day is the calendar date in this zone. */
const MARKET_TIME_ZONE: Record<Market, string> = {
  US: 'America/New_York',
  KR: 'Asia/Seoul',
};

export interface PriceEvent {
  market: Market;
  symbol: string;
  currency: string;
  price: number;
  volume: number | undefined;
  /** Trade time, UTC epoch milliseconds. */
  timestamp: number;
}

export interface Instrument {
  id: number;
  market: Market;
  symbol: string;
  currency: string;
}

export const RULE_TYPES = ['PRICE', 'PERCENT_CHANGE', 'DAILY_CHANGE', 'TRAILING_DROP'] as const;
export type RuleType = (typeof RULE_TYPES)[number];

export const OPERATORS = ['GTE', 'LTE'] as const;
export type Operator = (typeof OPERATORS)[number];

export interface AlertRule {
  id: number;
  instrumentId: number;
  name: string;
  type: RuleType;
  operator: Operator;
  threshold: number;
  /** Set only for PERCENT_CHANGE. */
  windowSeconds: number | undefined;
  cooldownSeconds: number;
}

/**
 * What each rule type measures, and the event type it fires per operator.
 * `reference` rules are measured against the daily reference rather than live prices alone.
 */
export const RULE_KINDS: Record<RuleType, { eventType: Record<Operator, string>; percent: boolean; reference: boolean }> = {
  PRICE: { eventType: { GTE: 'PRICE_CROSS_ABOVE', LTE: 'PRICE_CROSS_BELOW' }, percent: false, reference: false },
  PERCENT_CHANGE: { eventType: { GTE: 'PRICE_SURGE', LTE: 'PRICE_DROP' }, percent: true, reference: false },
  DAILY_CHANGE: { eventType: { GTE: 'DAILY_SURGE', LTE: 'DAILY_DROP' }, percent: true, reference: true },
  TRAILING_DROP: { eventType: { GTE: 'TRAILING_RECOVERY', LTE: 'TRAILING_DROP' }, percent: true, reference: true },
};

/** The longest PERCENT_CHANGE window. The rolling price window keeps this much history. */
export const MAX_WINDOW_SECONDS = 3600;

/** Formats a timestamp as the YYYY-MM-DD calendar date of each market. Built once, since every trade uses it. */
const DAY_FORMAT = {
  US: new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_TIME_ZONE.US }),
  KR: new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_TIME_ZONE.KR }),
} satisfies Record<Market, Intl.DateTimeFormat>;

export function tradingDay(market: Market, timestamp: number): string {
  return DAY_FORMAT[market].format(timestamp);
}

/** Toss accepts at most 100 subscriptions per connection. */
export const MAX_SUBSCRIPTIONS = 100;

export const DEFAULT_COOLDOWN_SECONDS = 1800;

/** The market of each Toss `StockInfo.market`. */
const TOSS_MARKETS: Record<string, Market> = {
  KOSPI: 'KR',
  KOSDAQ: 'KR',
  KR_ETC: 'KR',
  NYSE: 'US',
  NASDAQ: 'US',
  AMEX: 'US',
  US_ETC: 'US',
};

export function marketOf(tossMarket: string): Market | undefined {
  return TOSS_MARKETS[tossMarket];
}

export interface RuleInput {
  type: RuleType;
  operator: Operator;
  threshold: number;
  windowSeconds?: number | undefined;
  cooldownSeconds: number;
}

/** Why `input` is not a valid rule, or `undefined` when it is. */
export function ruleProblem(input: RuleInput): string | undefined {
  if (!Number.isFinite(input.threshold)) {
    return 'threshold must be a number';
  }
  if (input.type === 'PRICE' && input.threshold <= 0) {
    return 'a PRICE threshold must be positive';
  }
  if ((input.type === 'PERCENT_CHANGE') !== (input.windowSeconds !== undefined)) {
    return 'window seconds are required for PERCENT_CHANGE and allowed only there';
  }
  const window = input.windowSeconds;
  if (window !== undefined && (!Number.isInteger(window) || window <= 0 || window > MAX_WINDOW_SECONDS)) {
    return `window seconds must be a whole number from 1 to ${String(MAX_WINDOW_SECONDS)}`;
  }
  if (!Number.isInteger(input.cooldownSeconds) || input.cooldownSeconds < 0) {
    return 'cooldown seconds must be a whole number of 0 or more';
  }
  return undefined;
}

export function defaultRuleName(symbol: string, input: RuleInput): string {
  const parts = [symbol, input.type, input.operator, String(input.threshold)];
  if (input.windowSeconds !== undefined) {
    parts.push(`${String(input.windowSeconds)}s`);
  }
  return parts.join(' ');
}
