import { InvalidArgumentError, type Command } from 'commander';
import { ENV_KEYS, loadDefaultAccount } from '../config/env.js';
import { defaultApiCommandDeps, type ApiCommandDeps } from './api-command.js';

/** Deps of a command that acts on one account (`X-Tossinvest-Account`). */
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
    throw new InvalidArgumentError('must be a positive integer (accountSeq from `account`).');
  }
  return seq;
}

export function addAccountOption(command: Command): Command {
  return command.option(
    '-a, --account <seq>',
    `accountSeq from \`account\` (default: ${ENV_KEYS.defaultAccount})`,
    parseAccountSeq,
  );
}

/** The account header: `--account` wins, else the saved default account. */
export function accountHeader(
  options: AccountOption,
  deps: AccountScopedDeps,
): Record<string, string> {
  return { 'X-Tossinvest-Account': String(resolveAccount(options.account, deps)) };
}

function resolveAccount(option: number | undefined, deps: AccountScopedDeps): number {
  if (option !== undefined) return option;
  const saved = deps.defaultAccount();
  if (saved === undefined) {
    throw new Error(
      'No account given. Pass --account or run `toss-invest-cli account --select-default-account`.',
    );
  }
  try {
    return parseAccountSeq(saved);
  } catch {
    throw new Error(`${ENV_KEYS.defaultAccount} must be a positive integer, got '${saved}'.`);
  }
}
