import { describe, expect, it } from 'vitest';
import {
  formatIso,
  isTimeZone,
  localizeDateTimes,
  timeZoneChoices,
} from '../../src/time/timezone.js';

describe('timeZoneChoices', () => {
  it('lists IANA zones plus UTC and the system zone, sorted', () => {
    const choices = timeZoneChoices('Etc/GMT+5');

    expect(choices).toEqual(expect.arrayContaining(['Asia/Seoul', 'UTC', 'Etc/GMT+5']));
    expect(choices).toEqual([...choices].sort());
    expect(new Set(choices).size).toBe(choices.length);
  });
});

describe('isTimeZone', () => {
  it('accepts IANA names and rejects anything else', () => {
    expect(isTimeZone('Asia/Seoul')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('formatIso', () => {
  const instant = Date.parse('2026-10-01T06:30:00+09:00');

  it.each([
    ['Asia/Seoul', '2026-10-01T06:30:00+09:00'],
    ['America/New_York', '2026-09-30T17:30:00-04:00'],
    ['UTC', '2026-09-30T21:30:00+00:00'],
    ['Asia/Kolkata', '2026-10-01T03:00:00+05:30'],
  ])('writes the instant in %s as %s', (zone, expected) => {
    expect(formatIso(instant, zone)).toBe(expected);
  });

  it('follows daylight saving time and keeps milliseconds', () => {
    expect(formatIso(Date.parse('2026-01-15T12:00:00.250Z'), 'America/New_York')).toBe(
      '2026-01-15T07:00:00.250-05:00',
    );
  });
});

describe('localizeDateTimes', () => {
  it('rewrites nested date-times and leaves other strings alone', () => {
    const result = localizeDateTimes(
      {
        timestamp: '2026-11-27T06:00:00Z',
        items: [{ at: '2026-11-27T15:00:00+09:00', date: '2026-11-27', name: 'AAPL' }],
        count: 1,
        missing: null,
      },
      'UTC',
    );

    expect(result).toEqual({
      timestamp: '2026-11-27T06:00:00+00:00',
      items: [{ at: '2026-11-27T06:00:00+00:00', date: '2026-11-27', name: 'AAPL' }],
      count: 1,
      missing: null,
    });
  });
});
