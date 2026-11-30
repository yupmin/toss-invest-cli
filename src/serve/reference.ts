import { callApi, type ApiContext } from '../auth/client.js';
import { tradingDay, type Instrument, type Market } from './domain.js';
import type { DailyReference } from './monitor.js';

interface Candle {
  timestamp: string;
  highPrice: string;
  closePrice: string;
}

function toNumber(value: string | undefined): number | undefined {
  const n = Number(value);
  return value !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Previous close and today's high from the two latest daily candles, newest
 * first. When the newest candle is from `day` in the market's calendar, the
 * one before it holds the previous close. Otherwise the market has not traded
 * today yet. US candles start at midnight New York time (05:00Z in winter).
 */
export function referenceFromCandles(candles: Candle[], market: Market, day: string): DailyReference {
  const [latest, before] = candles;
  if (latest === undefined) {
    return { day, previousClose: undefined, dayHigh: undefined };
  }
  if (tradingDay(market, Date.parse(latest.timestamp)) === day) {
    return { day, previousClose: toNumber(before?.closePrice), dayHigh: toNumber(latest.highPrice) };
  }
  return { day, previousClose: toNumber(latest.closePrice), dayHigh: undefined };
}

export function createReferenceLoader(ctx: ApiContext) {
  return async (instrument: Instrument, day: string): Promise<DailyReference> => {
    const response = await callApi<{ result: { candles: Candle[] } }>(
      { method: 'GET', path: '/api/v1/candles', query: { symbol: instrument.symbol, interval: '1d', count: 2 } },
      ctx,
    );
    return referenceFromCandles(response.result.candles, instrument.market, day);
  };
}
