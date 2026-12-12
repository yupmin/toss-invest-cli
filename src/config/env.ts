import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { isTimeZone, systemTimeZone } from '../time/timezone.js';

export const ENV_PREFIX = 'TOSS_INVEST_';

export const ENV_KEYS = {
  apiBaseUrl: `${ENV_PREFIX}API_BASE_URL`,
  clientId: `${ENV_PREFIX}CLIENT_ID`,
  clientSecret: `${ENV_PREFIX}CLIENT_SECRET`,
  defaultAccount: `${ENV_PREFIX}DEFAULT_ACCOUNT`,
  timeZone: `${ENV_PREFIX}TIMEZONE`,
  readOnly: `${ENV_PREFIX}READ_ONLY`,
  database: `${ENV_PREFIX}DATABASE`,
  sqlitePath: `${ENV_PREFIX}SQLITE_PATH`,
  mysqlHost: `${ENV_PREFIX}MYSQL_HOST`,
  mysqlUsername: `${ENV_PREFIX}MYSQL_USERNAME`,
  mysqlPassword: `${ENV_PREFIX}MYSQL_PASSWORD`,
  mysqlDatabase: `${ENV_PREFIX}MYSQL_DATABASE`,
} as const;

type Check = (value: string) => true | string;

/** Keys that `config set` and `config unset` change, by their command-line name. */
export const SETTINGS = {
  'default-account': {
    key: ENV_KEYS.defaultAccount,
    check: (value) => /^[1-9]\d*$/.test(value) || 'must be a positive integer (accountSeq from `account`)',
  },
  'read-only': {
    key: ENV_KEYS.readOnly,
    check: (value) => value === '0' || value === '1' || 'must be 1 (refuse orders) or 0 (allow orders)',
  },
  timezone: {
    key: ENV_KEYS.timeZone,
    check: (value) => isTimeZone(value) || 'must be an IANA time zone such as Asia/Seoul',
  },
} as const satisfies Record<string, { key: string; check: Check }>;

export type SettingName = keyof typeof SETTINGS;

const CREDENTIAL_FIELDS = ['clientId', 'clientSecret'] as const;

export interface Credentials {
  clientId: string;
  clientSecret: string;
}

const FILE_MODE = 0o600;
const QUOTES = ["'", '"', '`'] as const;

export function envFilePath(dir: string): string {
  return join(dir, '.env');
}

export function validateValue(value: string): true | string {
  if (value === '') {
    return 'Value must not be empty';
  }
  if (/['\n\r]/.test(value)) {
    return 'Value must not contain single quotes or line breaks';
  }
  return true;
}

function quote(key: string, value: string): string {
  for (const q of QUOTES) {
    const line = `${key}=${q}${value}${q}`;
    if (parseEnv(line)[key] === value) {
      return line;
    }
  }
  throw new Error(`Cannot serialize value of ${key}`);
}

/** Sets each key in `<dir>/.env`, or removes it when its value is `undefined`. */
export function writeEnv(dir: string, values: Record<string, string | undefined>): string {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) {
      continue;
    }
    const result = validateValue(value);
    if (result !== true) {
      throw new Error(`${key}: ${result}`);
    }
  }

  const path = envFilePath(dir);
  const existing = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  const content = Object.entries({ ...existing, ...values })
    .flatMap(([key, value]) => (value === undefined ? [] : [quote(key, value)]))
    .join('\n');

  writeFileSync(path, `${content}\n`, { mode: FILE_MODE });
  // writeFile's mode applies only on create; tighten a pre-existing file too.
  chmodSync(path, FILE_MODE);
  return path;
}

export function loadEnvFile(dir: string): boolean {
  const path = envFilePath(dir);
  if (!existsSync(path)) {
    return false;
  }
  process.loadEnvFile(path);
  return true;
}

const VISIBLE = 8;
const SHOW_HEAD_FROM = 20;

/** Under 20 chars: only the last 8 show. 20 or more: the first and last 8 show. */
export function maskSecret(secret: string): string {
  if (secret.length <= VISIBLE) {
    return '*'.repeat(secret.length);
  }
  const head = secret.length >= SHOW_HEAD_FROM ? secret.slice(0, VISIBLE) : '';
  const tail = secret.slice(-VISIBLE);
  return head + '*'.repeat(secret.length - head.length - VISIBLE) + tail;
}

/**
 * Reads credentials from `<dir>/.env` and the process environment.
 * Throws when either value is missing.
 */
export function loadCredentials(dir: string): Credentials {
  loadEnvFile(dir);
  const clientId = readEnv(ENV_KEYS.clientId);
  const clientSecret = readEnv(ENV_KEYS.clientSecret);
  if (clientId === undefined || clientSecret === undefined) {
    const missing = CREDENTIAL_FIELDS.map((field) => ENV_KEYS[field]).filter(
      (key) => readEnv(key) === undefined,
    );
    throw new Error(
      `Missing credentials (${missing.join(', ')}). Run \`toss-invest-cli config init\` first.`,
    );
  }
  return { clientId, clientSecret };
}

/** An environment variable, with an empty value read as unset. */
export function readEnv(key: string): string | undefined {
  const value = process.env[key];
  return value === '' ? undefined : value;
}

export function loadDefaultAccount(dir: string): string | undefined {
  loadEnvFile(dir);
  return readEnv(ENV_KEYS.defaultAccount);
}

export function loadTimeZone(dir: string): string {
  loadEnvFile(dir);
  const value = process.env[ENV_KEYS.timeZone];
  if (value === undefined || value === '') {
    return systemTimeZone();
  }
  if (!isTimeZone(value)) {
    throw new Error(`${ENV_KEYS.timeZone} is not an IANA time zone: '${value}'. Run \`toss-invest-cli config set timezone <zone>\`.`);
  }
  return value;
}

/**
 * Zone for local brokerage `show` output. When `TOSS_INVEST_TIMEZONE` is unset, returns `undefined` so
 * timestamps stay as stored UTC (`...Z`). When set, returns that IANA zone (same key as API output).
 */
export function loadBrokerageOutputTimeZone(dir: string): string | undefined {
  loadEnvFile(dir);
  const value = process.env[ENV_KEYS.timeZone];
  if (value === undefined || value === '') {
    return undefined;
  }
  if (!isTimeZone(value)) {
    throw new Error(`${ENV_KEYS.timeZone} is not an IANA time zone: '${value}'. Run \`toss-invest-cli config set timezone <zone>\`.`);
  }
  return value;
}

/** Read-only unless `TOSS_INVEST_READ_ONLY` is exactly `0`. */
export function loadReadOnly(dir: string): boolean {
  loadEnvFile(dir);
  return process.env[ENV_KEYS.readOnly] !== '0';
}
