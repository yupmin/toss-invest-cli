import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_API_BASE_URL, loadApiBaseUrl } from '../../src/config/api-base-url.js';
import { ENV_KEYS, writeEnv } from '../../src/config/env.js';

let dir: string;

beforeEach(async () => {
  Reflect.deleteProperty(process.env, ENV_KEYS.apiBaseUrl);
  dir = await mkdtemp(join(tmpdir(), 'toss-api-base-'));
});

afterEach(async () => {
  Reflect.deleteProperty(process.env, ENV_KEYS.apiBaseUrl);
  await rm(dir, { recursive: true, force: true });
});

describe('loadApiBaseUrl', () => {
  it('defaults to production when unset', () => {
    expect(loadApiBaseUrl(dir)).toBe(DEFAULT_API_BASE_URL);
  });

  it('reads TOSS_INVEST_API_BASE_URL from .env', () => {
    writeEnv(dir, { [ENV_KEYS.apiBaseUrl]: 'http://127.0.0.1:4010' });
    expect(loadApiBaseUrl(dir)).toBe('http://127.0.0.1:4010');
  });

  it('strips a trailing slash', () => {
    writeEnv(dir, { [ENV_KEYS.apiBaseUrl]: 'http://127.0.0.1:4010/' });
    expect(loadApiBaseUrl(dir)).toBe('http://127.0.0.1:4010');
  });

  it('rejects invalid URLs', () => {
    writeEnv(dir, { [ENV_KEYS.apiBaseUrl]: 'not-a-url' });
    expect(() => loadApiBaseUrl(dir)).toThrow(`${ENV_KEYS.apiBaseUrl} must be a valid URL`);
  });
});