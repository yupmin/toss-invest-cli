import { input, password } from '@inquirer/prompts';
import { Command } from 'commander';
import {
  ENV_KEYS,
  loadEnvFile,
  maskSecret,
  validateValue,
  writeCredentials,
} from '../config/env.js';

export type Validate = (value: string) => true | string;

export interface ConfigDeps {
  cwd: () => string;
  prompt: {
    input: (message: string, validate: Validate) => Promise<string>;
    password: (message: string, validate: Validate) => Promise<string>;
  };
}

const defaultDeps: ConfigDeps = {
  cwd: () => process.cwd(),
  prompt: {
    input: (message, validate) => input({ message, validate }),
    password: (message, validate) => password({ message, validate, mask: '*' }),
  },
};

const NOT_SET = '(not set)';

export function createConfigCommand(deps: ConfigDeps = defaultDeps): Command {
  const config = new Command('config').description(
    'Manage Toss Invest API credentials in ./.env',
  );

  config
    .command('init')
    .description('Prompt for credentials and write them to ./.env')
    .action(async () => {
      const clientId = await deps.prompt.input('Client ID:', validateValue);
      const clientSecret = await deps.prompt.password(
        'Client Secret:',
        validateValue,
      );
      const path = writeCredentials(deps.cwd(), { clientId, clientSecret });
      console.log(`Wrote credentials to ${path}`);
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
    });

  return config;
}
