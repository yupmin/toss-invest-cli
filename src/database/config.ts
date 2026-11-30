import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ENV_KEYS, loadEnvFile } from '../config/env.js';
import { STATE_DIR_NAME } from '../config/state-dir.js';

export const DATABASE_KINDS = ['sqlite', 'mysql'] as const;
export type DatabaseKind = (typeof DATABASE_KINDS)[number];

export interface SqliteConfig {
  kind: 'sqlite';
  /** Absolute path of the database file. */
  path: string;
}

export interface MysqlConfig {
  kind: 'mysql';
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
}

export type DatabaseConfig = SqliteConfig | MysqlConfig;

/** Relative to the working directory, like `.env`. */
export const DEFAULT_SQLITE_PATH = join(STATE_DIR_NAME, 'toss-invest.sqlite');

interface HostAndPort {
  host: string;
  port?: number;
}

/** `host` or `host:port`, with a port from 1 to 65535. */
export function parseHost(value: string): HostAndPort | string {
  const match = /^([^\s:]+)(?::(\d+))?$/.exec(value.trim());
  if (match === null) return 'use host or host:port, such as localhost or db.example.com:3306';
  const [, host = '', port] = match;
  if (port === undefined) return { host };
  const number = Number(port);
  if (number < 1 || number > 65535) return 'the port must be from 1 to 65535';
  return { host, port: number };
}

/** Creates the SQLite file (mode 0600) and its folder (mode 0700) when they do not exist. */
export function createSqliteFile(config: SqliteConfig): void {
  mkdirSync(dirname(config.path), { recursive: true, mode: 0o700 });
  closeSync(openSync(config.path, 'a', 0o600));
}

export function describeDatabase(config: DatabaseConfig): string {
  if (config.kind === 'sqlite') return `SQLite ${config.path}`;
  const port = config.port === undefined ? '' : `:${String(config.port)}`;
  return `MySQL ${config.user}@${config.host}${port}/${config.database}`;
}

function env(key: string): string | undefined {
  const value = process.env[key];
  return value === '' ? undefined : value;
}

const SETUP_HINT = 'Run `toss-invest-cli config database <sqlite|mysql>`.';

/**
 * Reads the database settings from `<dir>/.env` and the process environment.
 * Without `TOSS_INVEST_DATABASE` the database is SQLite.
 */
export function loadDatabaseConfig(dir: string): DatabaseConfig {
  loadEnvFile(dir);
  const kind = env(ENV_KEYS.database) ?? 'sqlite';
  if (kind === 'sqlite') {
    return { kind, path: resolve(dir, env(ENV_KEYS.sqlitePath) ?? DEFAULT_SQLITE_PATH) };
  }
  if (kind !== 'mysql') {
    throw new Error(`${ENV_KEYS.database} must be sqlite or mysql, not '${kind}'. ${SETUP_HINT}`);
  }
  const hostValue = env(ENV_KEYS.mysqlHost);
  const user = env(ENV_KEYS.mysqlUsername);
  const database = env(ENV_KEYS.mysqlDatabase);
  if (hostValue === undefined || user === undefined || database === undefined) {
    const missing = [ENV_KEYS.mysqlHost, ENV_KEYS.mysqlUsername, ENV_KEYS.mysqlDatabase].filter(
      (key) => env(key) === undefined,
    );
    throw new Error(`Missing MySQL settings (${missing.join(', ')}). ${SETUP_HINT}`);
  }
  const host = parseHost(hostValue);
  if (typeof host === 'string') {
    throw new Error(`${ENV_KEYS.mysqlHost} is invalid: ${host}. ${SETUP_HINT}`);
  }
  return { kind, ...host, user, password: env(ENV_KEYS.mysqlPassword) ?? '', database };
}
