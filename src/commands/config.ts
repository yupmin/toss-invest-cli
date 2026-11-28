import { input, password, select } from '@inquirer/prompts';
import { Argument, Command, InvalidArgumentError } from 'commander';
import {
  ENV_KEYS,
  loadEnvFile,
  maskSecret,
  SETTINGS,
  validateValue,
  type SettingName,
  writeEnv,
} from '../config/env.js';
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
};

const NOT_SET = '(not set)';

function settingArgument(): Argument {
  return new Argument('<name>', 'setting to change').choices(Object.keys(SETTINGS));
}

export function createConfigCommand(deps: ConfigDeps = defaultDeps): Command {
  const config = new Command('config').description(
    'Manage Toss Invest API credentials in ./.env',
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

  return config;
}
