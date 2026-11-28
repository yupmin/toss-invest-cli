import { Command, InvalidArgumentError } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import {
  accountHeader,
  addAccountOption,
  defaultAccountScopedDeps,
  type AccountOption,
  type AccountScopedDeps,
} from './account-option.js';
import { printApiResult } from './api-command.js';

/** `transactionTypes` values of `GET /api/v1/transactions`. */
export const TRANSACTION_TYPES = [
  'BUY',
  'SELL',
  'SECURITIES_TRANSFER_IN',
  'SECURITIES_TRANSFER_OUT',
  'DEPOSIT',
  'WITHDRAWAL',
  'EXCHANGE_IN',
  'EXCHANGE_OUT',
  'DIVIDEND',
  'INTEREST',
  'FEE',
] as const;

interface TransactionOptions extends OutputOptions, AccountOption {
  types?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

function parseTypes(value: string): string {
  const types = value.split(',').map((type) => type.trim().toUpperCase());
  const unknown = types.filter((type) => !(TRANSACTION_TYPES as readonly string[]).includes(type));
  if (unknown.length > 0) {
    throw new InvalidArgumentError(
      `unknown type ${unknown.map((type) => `'${type}'`).join(', ')}. Use: ${TRANSACTION_TYPES.join(', ')}`,
    );
  }
  return types.join(',');
}

function parseDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new InvalidArgumentError('must be a date like 2026-09-01.');
  }
  return value;
}

function parseLimit(value: string): number {
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new InvalidArgumentError('must be an integer from 1 to 100.');
  }
  return limit;
}

export function createTransactionCommand(
  deps: AccountScopedDeps = defaultAccountScopedDeps,
): Command {
  const transaction = addAccountOption(
    new Command('transaction').description('List transactions of an account (one page)'),
  )
    .option('-t, --types <types>', 'comma-separated transaction types (e.g. BUY,SELL)', parseTypes)
    .option('--from <date>', 'first settlement date, KST (e.g. 2026-09-01)', parseDate)
    .option('--to <date>', 'last settlement date, KST (e.g. 2026-09-30)', parseDate)
    .option('--cursor <cursor>', 'nextCursor of the previous page')
    .option('--limit <n>', 'page size, 1-100 (server default 20)', parseLimit);
  return addOutputOptions(transaction).action((options: TransactionOptions) =>
    printApiResult(
      {
        method: 'GET',
        path: '/api/v1/transactions',
        query: {
          transactionTypes: options.types,
          from: options.from,
          to: options.to,
          cursor: options.cursor,
          limit: options.limit,
        },
        headers: accountHeader(options, deps),
      },
      options,
      deps,
    ),
  );
}
