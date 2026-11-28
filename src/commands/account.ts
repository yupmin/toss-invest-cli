import { select } from '@inquirer/prompts';
import { Command } from 'commander';
import { callApi } from '../auth/client.js';
import { ENV_KEYS, writeEnv } from '../config/env.js';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printApiResult, type ApiCommandDeps } from './api-command.js';

/** An item of `GET /api/v1/accounts`. */
export interface Account {
  accountNo: string;
  accountSeq: number;
  accountType: string;
}

export interface Choice<T> {
  name: string;
  value: T;
}

export interface AccountDeps extends ApiCommandDeps {
  cwd: () => string;
  select: <T>(message: string, choices: Choice<T>[]) => Promise<T>;
}

const defaultDeps: AccountDeps = {
  ...defaultApiCommandDeps,
  cwd: () => process.cwd(),
  select: (message, choices) => select({ message, choices }),
};

interface AccountOptions extends OutputOptions {
  selectDefaultAccount?: boolean;
}

const ACCOUNTS_REQUEST = { method: 'GET', path: '/api/v1/accounts' } as const;

async function selectDefaultAccount(deps: AccountDeps): Promise<void> {
  const { result } = await callApi<{ result: Account[] }>(ACCOUNTS_REQUEST, deps.context());
  if (result.length === 0) throw new Error('No accounts found for this client.');
  const seq = await deps.select(
    'Default account:',
    result.map((account) => ({
      name: `${account.accountNo} (${account.accountType}, accountSeq ${String(account.accountSeq)})`,
      value: account.accountSeq,
    })),
  );
  const path = writeEnv(deps.cwd(), { [ENV_KEYS.defaultAccount]: String(seq) });
  console.log(`Saved ${ENV_KEYS.defaultAccount}=${String(seq)} to ${path}`);
}

export function createAccountCommand(deps: AccountDeps = defaultDeps): Command {
  const account = new Command('account')
    .description('List accounts')
    .option('--select-default-account', `choose an account and save it as ${ENV_KEYS.defaultAccount} in ./.env`);
  return addOutputOptions(account).action((options: AccountOptions) =>
    options.selectDefaultAccount === true
      ? selectDefaultAccount(deps)
      : printApiResult(ACCOUNTS_REQUEST, options, deps),
  );
}
