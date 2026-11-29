import { describe, expect, it } from 'vitest';
import { referenceFromCandles } from '../../src/serve/reference.js';

const candles = [
  { timestamp: '2026-11-27T05:00:00+00:00', highPrice: '151.98', closePrice: '150.49' },
  { timestamp: '2026-11-25T05:00:00+00:00', highPrice: '150.37', closePrice: '149.3' },
];

describe('referenceFromCandles', () => {
  it('takes the close before today and today high when today has a candle', () => {
    expect(referenceFromCandles(candles, 'US', '2026-11-27')).toEqual({ day: '2026-11-27', previousClose: 149.3, dayHigh: 151.98 });
  });

  it('takes the latest close and no high before the first trade of the day', () => {
    expect(referenceFromCandles(candles, 'US', '2026-11-30')).toEqual({ day: '2026-11-30', previousClose: 150.49, dayHigh: undefined });
  });

  it('reads Korean candles in Seoul time', () => {
    const kr = [
      { timestamp: '2026-03-25T00:00:00+09:00', highPrice: '72300', closePrice: '72000' },
      { timestamp: '2026-03-24T00:00:00+09:00', highPrice: '71800', closePrice: '71600' },
    ];
    expect(referenceFromCandles(kr, 'KR', '2026-03-25')).toEqual({ day: '2026-03-25', previousClose: 71600, dayHigh: 72300 });
  });
});
