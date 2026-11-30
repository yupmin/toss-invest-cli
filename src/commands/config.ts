import { input, password, select } from '@inquirer/prompts';
import { resolve } from 'node:path';
import { Argument, Command, InvalidArgumentError } from 'commander';
import { openBookmarkRepository } from '../bookmark/repository.js';
import {
  ENV_KEYS,
  loadEnvFile,
  maskSecret,
  SETTINGS,
  validateValue,
  type SettingName,
  writeEnv,
} from '../config/env.js';
import {
  DATABASE_KINDS,
  DEFAULT_SQLITE_PATH,
  describeDatabase,
  loadDatabaseConfig,
  parseHost,
  type DatabaseConfig,
  type DatabaseKind,
  type MysqlConfig,
} from '../database/config.js';
import { systemTimeZone, timeZoneChoices } from '../time/timezone.js';

export type Validate = (value: string) => true | string;

export interface ConfigDeps {
  cwd: () => string;
  prompt: {
    input: (message: string, validate: Validate) => Promise<string>;
    password: (message: string, validate: Validate) => Promise<string>;
    select: (message: string, choices: string[], initial: string) => Promise<string>;
  };
  systemTimeZone: () => string;
  /** Opens the database and closes it again; fails when that is not possible. */
  checkDatabase: (config: DatabaseConfig) => Promise<void>;
}

export async function checkDatabase(config: DatabaseConfig): Promise<void> {
  const repository = await openBookmarkRepository(config);
  await repository.close();
}

const defaultDeps: ConfigDeps = {
  cwd: () => process.cwd(),
  prompt: {
    input: (message, validate) => input({ message, validate }),
    password: (message, validate) => password({ message, validate, mask: '*' }),
    select: (message, choices, initial) =>
      select({ message, choices, default: initial, pageSize: 15 }),
  },
  systemTimeZone,
  checkDatabase,
};

const NOT_SET = '(not set)';

const GENERATE_HINT = 'Run `toss-invest-cli config database generate` to create the bookmark tables.';

function validateHost(value: string): true | string {
  const host = parseHost(value);
  return typeof host === 'string' ? host : validateValue(value);
}

function validatePassword(value: string): true | string {
  return value === '' || validateValue(value);
}

/** The driver's reason; a refused connection on several addresses has an empty message. */
/** The error's message without a final period, so it can sit inside a sentence. */
function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error).replace(/\.$/, '');
  const { code } = error as { code?: unknown };
  const message = error.message.replace(/\.$/, '');
  return message !== '' ? message : typeof code === 'string' ? code : error.name;
}

function settingArgument(): Argument {
  return new Argument('<name>', 'setting to change').choices(Object.keys(SETTINGS));
}

export function createConfigCommand(deps: ConfigDeps = defaultDeps): Command {
  const config = new Command('config').description(
    'Manage Toss Invest API credentials, settings and the bookmark database in ./.env',
  );

  config
    .command('init')
    .description('Prompt for credentials and the time zone and write them to ./.env')
    .action(async () => {
      const clientId = await deps.prompt.input('Client ID:', validateValue);
      const clientSecret = await deps.prompt.password(
        'Client Secret:',
        validateValue,
      );
      const system = deps.systemTimeZone();
      const timeZone = await deps.prompt.select(
        `Time zone (system: ${system}):`,
        timeZoneChoices(system),
        system,
      );
      const path = writeEnv(deps.cwd(), {
        [ENV_KEYS.clientId]: clientId,
        [ENV_KEYS.clientSecret]: clientSecret,
        [ENV_KEYS.timeZone]: timeZone,
      });
      console.log(`Wrote credentials and ${ENV_KEYS.timeZone}=${timeZone} to ${path}`);
    });

  config
    .command('show')
    .description('Show the configured credentials (secret masked)')
    .action(() => {
      const dir = deps.cwd();
      if (!loadEnvFile(dir)) {
        console.warn(`Warning: .env not found in ${dir}`);
      }
      const clientId = process.env[ENV_KEYS.clientId];
      const clientSecret = process.env[ENV_KEYS.clientSecret];
      console.log(`${ENV_KEYS.clientId}: ${clientId ?? NOT_SET}`);
      console.log(
        `${ENV_KEYS.clientSecret}: ${clientSecret === undefined ? NOT_SET : maskSecret(clientSecret)}`,
      );
      console.log(`${ENV_KEYS.defaultAccount}: ${process.env[ENV_KEYS.defaultAccount] ?? NOT_SET}`);
      const readOnly = process.env[ENV_KEYS.readOnly];
      console.log(`${ENV_KEYS.readOnly}: ${readOnly ?? `${NOT_SET}, orders refused`}`);
      const timeZone = process.env[ENV_KEYS.timeZone];
      console.log(
        `${ENV_KEYS.timeZone}: ${timeZone ?? `${NOT_SET}, using system ${deps.systemTimeZone()}`}`,
      );
    });

  config
    .command('set')
    .description('Save one setting to ./.env')
    .addArgument(settingArgument())
    .argument('<value>', 'accountSeq for default-account, 1 or 0 for read-only, IANA zone for timezone')
    .action((name: SettingName, value: string) => {
      const { key, check } = SETTINGS[name];
      const result = check(value);
      if (result !== true) throw new InvalidArgumentError(`${name} ${result}.`);
      const path = writeEnv(deps.cwd(), { [key]: value });
      console.log(`Saved ${key}=${value} to ${path}`);
    });

  config
    .command('unset')
    .description('Remove one setting from ./.env')
    .addArgument(settingArgument())
    .action((name: SettingName) => {
      const { key } = SETTINGS[name];
      const path = writeEnv(deps.cwd(), { [key]: undefined });
      console.log(`Removed ${key} from ${path}`);
    });

  const database = config
    .command('database')
    .description('Choose the bookmark database (sqlite or mysql) and save it to ./.env')
    .addArgument(
      new Argument('[kind]', 'database driver').choices(DATABASE_KINDS).default('sqlite'),
    )
    .option(
      '--path <path>',
      `SQLite file, relative to the working directory (default: ${DEFAULT_SQLITE_PATH})`,
    )
    .action(async (kind: DatabaseKind, options: { path?: string }) => {
      const dir = deps.cwd();
      if (kind === 'sqlite') {
        const path = options.path ?? DEFAULT_SQLITE_PATH;
        const sqlite: DatabaseConfig = { kind, path: resolve(dir, path) };
        await deps.checkDatabase(sqlite);
        const envPath = writeEnv(dir, {
          [ENV_KEYS.database]: kind,
          [ENV_KEYS.sqlitePath]: path,
        });
        console.log(`Opened ${describeDatabase(sqlite)}`);
        console.log(`Saved ${ENV_KEYS.database}=${kind} and ${ENV_KEYS.sqlitePath}=${path} to ${envPath}`);
        console.log(GENERATE_HINT);
        return;
      }
      if (options.path !== undefined) throw new InvalidArgumentError('--path applies only to sqlite.');
      const hostValue = await deps.prompt.input('MySQL host (host or host:port):', validateHost);
      const user = await deps.prompt.input('MySQL username:', validateValue);
      const password = await deps.prompt.password('MySQL password (empty for none):', validatePassword);
      const name = await deps.prompt.input('MySQL database:', validateValue);
      const host = parseHost(hostValue);
      if (typeof host === 'string') throw new InvalidArgumentError(host);
      const mysql: MysqlConfig = {
        kind,
        ...host,
        user,
        password,
        database: name,
      };
      try {
        await deps.checkDatabase(mysql);
      } catch (error) {
        throw new Error(
          `Cannot connect to ${describeDatabase(mysql)}: ${reason(error)}. Nothing was saved.`,
          { cause: error },
        );
      }
      const envPath = writeEnv(dir, {
        [ENV_KEYS.database]: kind,
        [ENV_KEYS.mysqlHost]: hostValue.trim(),
        [ENV_KEYS.mysqlUsername]: user,
        [ENV_KEYS.mysqlPassword]: password === '' ? undefined : password,
        [ENV_KEYS.mysqlDatabase]: name,
      });
      console.log(`Connected to ${describeDatabase(mysql)}`);
      console.log(`Saved ${ENV_KEYS.database}=${kind} and the MySQL settings to ${envPath}`);
      console.log(GENERATE_HINT);
    });

  database
    .command('generate')
    .description(
      'Create the bookmark tables that do not exist and check the columns of those that do',
    )
    .action(async () => {
      const target = loadDatabaseConfig(deps.cwd());
      const repository = await openBookmarkRepository(target);
      let reports;
      try {
        reports = await repository.generateSchema();
      } finally {
        await repository.close();
      }
      console.log(`Database: ${describeDatabase(target)}`);
      for (const { table, created, mismatches } of reports) {
        if (created) {
          console.log(`Created table ${table}`);
        } else if (mismatches.length === 0) {
          console.log(`Table ${table} already exists and matches`);
        } else {
          console.log(`Table ${table} already exists but differs:`);
          for (const mismatch of mismatches) console.warn(`  ${mismatch}`);
        }
      }
      const count = reports.reduce((sum, report) => sum + report.mismatches.length, 0);
      if (count > 0) {
        throw new Error(
          `${String(count)} column mismatch(es). Fix those columns or drop the tables, then run generate again.`,
        );
      }
    });

  return config;
}
