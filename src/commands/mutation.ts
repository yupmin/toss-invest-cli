import { confirm } from '@inquirer/prompts';
import type { Command } from 'commander';
import type { ApiRequest } from '../http/send.js';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultAccountScopedDeps, type AccountOption, type AccountScopedDeps } from './account-option.js';
import { printApiResult } from './api-command.js';

export const SIDES = ['BUY', 'SELL'] as const;
export const ORDER_TYPES = ['LIMIT', 'MARKET'] as const;

export interface MutationDeps extends AccountScopedDeps {
  confirm: (message: string) => Promise<boolean>;
}

export const defaultMutationDeps: MutationDeps = {
  ...defaultAccountScopedDeps,
  confirm: (message) => {
    if (!process.stdin.isTTY) {
      return Promise.reject(new Error('Cannot ask for confirmation without a terminal. Pass --yes.'));
    }
    return confirm({ message, default: false });
  },
};

export interface MutationOptions extends OutputOptions, AccountOption {
  yes?: boolean;
}

export function withYesAndOutput(command: Command): Command {
  return addOutputOptions(command.option('-y, --yes', 'send without asking for confirmation'));
}

export function checkPrice(orderType: string, price: string | undefined, flag: string): void {
  if (orderType === 'LIMIT' && price === undefined) throw new Error(`${flag} is required for a LIMIT order.`);
  if (orderType === 'MARKET' && price !== undefined) {
    throw new Error(`${flag} is not allowed for a MARKET order.`);
  }
}

export async function sendConfirmed(
  summary: string,
  request: ApiRequest & { headers: Record<string, string> },
  options: MutationOptions,
  deps: MutationDeps,
): Promise<void> {
  const account = request.headers['X-Tossinvest-Account'] ?? '';
  if (options.yes !== true && !(await deps.confirm(`${summary} on accountSeq ${account}. Send?`))) {
    console.log('Not sent.');
    return;
  }
  await printApiResult(request, options, deps);
}
