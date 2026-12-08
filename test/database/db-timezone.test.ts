import { describe, expect, it } from 'vitest';
import { ENV_KEYS, SETTINGS } from '../../src/config/env.js';
import { DATABASE_MYSQL_CONNECTION_TIMEZONE } from '../../src/database/db-timezone.js';

describe('database MySQL connection timezone', () => {
  it('stays UTC for storage parity with ADR 0008 and SQLite', () => {
    expect(DATABASE_MYSQL_CONNECTION_TIMEZONE).toBe('Z');
  });

  it('uses the same env key as output display (TOSS_INVEST_TIMEZONE), not for the driver', () => {
    expect(SETTINGS.timezone.key).toBe(ENV_KEYS.timeZone);
    expect(DATABASE_MYSQL_CONNECTION_TIMEZONE).toBe('Z');
  });
});