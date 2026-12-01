import { describe, expect, it } from 'vitest';
import { BOOKMARK_MYSQL_CONNECTION_TIMEZONE } from '../../src/database/bookmark-timezone.js';
import { ENV_KEYS, SETTINGS } from '../../src/config/env.js';

describe('bookmark MySQL connection timezone', () => {
  it('stays UTC for storage parity with ADR 0008 and SQLite', () => {
    expect(BOOKMARK_MYSQL_CONNECTION_TIMEZONE).toBe('Z');
  });

  it('is not the config timezone setting (TOSS_INVEST_TIMEZONE is output-only)', () => {
    expect(SETTINGS.timezone.key).toBe(ENV_KEYS.timeZone);
    expect(BOOKMARK_MYSQL_CONNECTION_TIMEZONE).toBe('Z');
  });
});