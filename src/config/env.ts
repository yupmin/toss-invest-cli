import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { isTimeZone, systemTimeZone } from '../time/timezone.js';

export const ENV_PREFIX = 'TOSS_INVEST_';

export const ENV_KEYS = {
  clientId: `${ENV_PREFIX}CLIENT_ID`,
  clientSecret: `${ENV_PREFIX}CLIENT_SECRET`,
  defaultAccount: `${ENV_PREFIX}DEFAULT_ACCOUNT`,
  timeZone: `${ENV_PREFIX}TIMEZONE`,
} as const;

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
  if (value === '') return 'Value must not be empty';
  if (/['\n\r]/.test(value)) {
    return 'Value must not contain single quotes or line breaks';
  }
  return true;
}

function quote(key: string, value: string): string {
  for (const q of QUOTES) {
    const line = `${key}=${q}${value}${q}`;
    if (parseEnv(line)[key] === value) return line;
  }
  throw new Error(`Cannot serialize value of ${key}`);
}

/** Sets `values` in `<dir>/.env`, keeping its other keys. The file ends up mode 0600. */
export function writeEnv(dir: string, values: Record<string, string>): string {
  for (const [key, value] of Object.entries(values)) {
    const result = validateValue(value);
    if (result !== true) throw new Error(`${key}: ${result}`);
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
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}

const VISIBLE = 8;
const SHOW_HEAD_FROM = 20;

/** Under 20 chars: only the last 8 show. 20 or more: the first and last 8 show. */
export function maskSecret(secret: string): string {
  if (secret.length <= VISIBLE) return '*'.repeat(secret.length);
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
  const clientId = process.env[ENV_KEYS.clientId];
  const clientSecret = process.env[ENV_KEYS.clientSecret];
  if (!clientId || !clientSecret) {
    const missing = CREDENTIAL_FIELDS.map((field) => ENV_KEYS[field]).filter(
      (key) => !process.env[key],
    );
    throw new Error(
      `Missing credentials (${missing.join(', ')}). Run \`toss-invest-cli config init\` first.`,
    );
  }
  return { clientId, clientSecret };
}

/** The default accountSeq from `<dir>/.env` or the process environment, if set. */
export function loadDefaultAccount(dir: string): string | undefined {
  loadEnvFile(dir);
  const value = process.env[ENV_KEYS.defaultAccount];
  return value === '' ? undefined : value;
}

/** `TOSS_INVEST_TIMEZONE` from `<dir>/.env` or the environment, else the system zone. */
export function loadTimeZone(dir: string): string {
  loadEnvFile(dir);
  const value = process.env[ENV_KEYS.timeZone];
  if (value === undefined || value === '') return systemTimeZone();
  if (!isTimeZone(value)) {
    throw new Error(`${ENV_KEYS.timeZone} is not an IANA time zone: '${value}'. Run \`toss-invest-cli config init\`.`);
  }
  return value;
}
