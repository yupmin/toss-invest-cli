import { InvalidArgumentError, type Command } from 'commander';
import { ENV_KEYS, loadDefaultAccount } from '../config/env.js';
import { defaultApiCommandDeps, type ApiCommandDeps } from './api-command.js';

export interface AccountScopedDeps extends ApiCommandDeps {
  defaultAccount: () => string | undefined;
}

export const defaultAccountScopedDeps: AccountScopedDeps = {
  ...defaultApiCommandDeps,
  defaultAccount: () => loadDefaultAccount(process.cwd()),
};

export interface AccountOption {
  account?: number;
}

function parseAccountSeq(value: string): number {
  const seq = Number(value);
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    throw new InvalidArgumentError('must be a positive integer (accountSeq from `brokerage`).');
  }
  return seq;
}

export function addAccountOption(command: Command): Command {
  return command.option(
    '-a, --account <seq>',
    `accountSeq from \`brokerage\` (default: ${ENV_KEYS.defaultAccount})`,
    parseAccountSeq,
  );
}

export function accountHeader(
  options: AccountOption,
  deps: AccountScopedDeps,
): Record<string, string> {
  return { 'X-Tossinvest-Account': String(resolveAccount(options.account, deps)) };
}

function resolveAccount(option: number | undefined, deps: AccountScopedDeps): number {
  if (option !== undefined) {
    return option;
  }
  const saved = deps.defaultAccount();
  if (saved === undefined) {
    throw new Error(
      'No account given. Pass --account or run `toss-invest-cli brokerage --select-default-account`.',
    );
  }
  try {
    return parseAccountSeq(saved);
  } catch {
    throw new Error(`${ENV_KEYS.defaultAccount} must be a positive integer, got '${saved}'.`);
  }
}
