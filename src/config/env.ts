import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

export const ENV_PREFIX = 'TOSS_INVEST_';

export const ENV_KEYS = {
  clientId: `${ENV_PREFIX}CLIENT_ID`,
  clientSecret: `${ENV_PREFIX}CLIENT_SECRET`,
} as const;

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

export function writeCredentials(dir: string, creds: Credentials): string {
  for (const field of Object.keys(ENV_KEYS) as (keyof Credentials)[]) {
    const result = validateValue(creds[field]);
    if (result !== true) throw new Error(`${ENV_KEYS[field]}: ${result}`);
  }

  const path = envFilePath(dir);
  const existing = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  const merged: Record<string, string> = {
    ...existing,
    [ENV_KEYS.clientId]: creds.clientId,
    [ENV_KEYS.clientSecret]: creds.clientSecret,
  };
  const content = Object.entries(merged)
    .map(([key, value]) => quote(key, value))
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

export function maskSecret(secret: string): string {
  return secret.length <= 4 ? '***' : `***${secret.slice(-4)}`;
}
