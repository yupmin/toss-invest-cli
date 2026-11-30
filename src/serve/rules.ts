import type { AlertRule } from './domain.js';

export interface PricePoint {
  price: number;
  timestamp: number;
}

/** What the engine knows about one instrument when a trade arrives. */
export interface MarketView {
  last: PricePoint;
  /** The latest valid price at or before `timestamp`, if the rolling window still holds one. */
  priceAtOrBefore: (timestamp: number) => PricePoint | undefined;
  previousClose: number | undefined;
  dayHigh: number | undefined;
}

export interface Measurement {
  value: number;
  referencePrice: number | undefined;
}

/**
 * The value a rule compares with its threshold, or `undefined` when the data
 * to compute it is missing or too old. A missing value skips the evaluation.
 *
 * PERCENT_CHANGE uses the latest price at or before `t - window`. That price
 * must be newer than `t - 2 * window`, otherwise it is too old to compare.
 */
export function measure(rule: AlertRule, view: MarketView): Measurement | undefined {
  const { price, timestamp } = view.last;
  const percent = (reference: number | undefined): Measurement | undefined =>
    reference === undefined || reference <= 0
      ? undefined
      : { value: (price / reference - 1) * 100, referencePrice: reference };

  switch (rule.type) {
    case 'PRICE':
      return { value: price, referencePrice: undefined };
    case 'PERCENT_CHANGE': {
      const windowMs = (rule.windowSeconds ?? 0) * 1000;
      const reference = view.priceAtOrBefore(timestamp - windowMs);
      if (reference === undefined || reference.timestamp < timestamp - 2 * windowMs) {
        return undefined;
      }
      return percent(reference.price);
    }
    case 'DAILY_CHANGE':
      return percent(view.previousClose);
    case 'TRAILING_DROP':
      return percent(view.dayHigh === undefined ? undefined : Math.max(view.dayHigh, price));
  }
}

export interface RuleState {
  /** False until the first evaluation after start, reconnect or a new trading day. */
  primed: boolean;
  conditionMet: boolean;
  lastTriggeredAt: number | undefined;
  triggerCount: number;
}

export function initialState(past?: { lastTriggeredAt: number | undefined; triggerCount: number }): RuleState {
  return { primed: false, conditionMet: false, lastTriggeredAt: past?.lastTriggeredAt, triggerCount: past?.triggerCount ?? 0 };
}

type Outcome =
  /** First evaluation: records the current condition and never fires. */
  | 'prime'
  /** The condition did not change. */
  | 'hold'
  /** The condition went from true to false. */
  | 'clear'
  /** The condition went from false to true inside the cooldown. Discarded. */
  | 'suppress'
  /** The condition went from false to true after the cooldown. Sends an alert. */
  | 'fire';

function isMet(rule: AlertRule, value: number): boolean {
  return rule.operator === 'GTE' ? value >= rule.threshold : value <= rule.threshold;
}

/**
 * Advances a rule by one measurement. An alert fires only on a false to true
 * edge after the cooldown. A crossing inside the cooldown is dropped, and the
 * end of the cooldown alone never fires: the condition must clear and cross again.
 */
export function step(
  rule: AlertRule,
  state: RuleState,
  value: number,
  now: number,
): { outcome: Outcome; state: RuleState } {
  const met = isMet(rule, value);
  if (!state.primed) {
    return { outcome: 'prime', state: { ...state, primed: true, conditionMet: met } };
  }
  if (met === state.conditionMet) {
    return { outcome: 'hold', state };
  }
  if (!met) {
    return { outcome: 'clear', state: { ...state, conditionMet: false } };
  }

  const cooling =
    state.lastTriggeredAt !== undefined && now - state.lastTriggeredAt < rule.cooldownSeconds * 1000;
  if (cooling) {
    return { outcome: 'suppress', state: { ...state, conditionMet: true } };
  }
  return {
    outcome: 'fire',
    state: { ...state, conditionMet: true, lastTriggeredAt: now, triggerCount: state.triggerCount + 1 },
  };
}
