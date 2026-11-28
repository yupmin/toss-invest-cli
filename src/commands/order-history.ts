import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import {
  accountHeader,
  addAccountOption,
  defaultAccountScopedDeps,
  type AccountOption,
  type AccountScopedDeps,
} from './account-option.js';
import { printApiResult } from './api-command.js';
import { enumParser, parseDate, parseLimit } from './options.js';

const STATUSES = ['OPEN', 'CLOSED'] as const;

interface ListOptions extends OutputOptions, AccountOption {
  status: string;
  symbol?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

type GetOptions = OutputOptions & AccountOption;

export function createOrderHistoryCommand(
  deps: AccountScopedDeps = defaultAccountScopedDeps,
): Command {
  const orderHistory = new Command('order-history').description('Look up orders of an account');

  const list = addAccountOption(
    new Command('list').description('List open orders, or one page of closed orders'),
  )
    .requiredOption(
      '--status <status>',
      'OPEN (every pending order) or CLOSED (filled, canceled, rejected...)',
      enumParser(STATUSES),
    )
    .option('-s, --symbol <symbol>', 'only this symbol (e.g. 005930, AAPL)')
    .option('--from <date>', 'first order date, KST (e.g. 2026-09-01)', parseDate)
    .option('--to <date>', 'last order date, KST (e.g. 2026-09-30)', parseDate)
    .option('--cursor <cursor>', 'nextCursor of the previous page (CLOSED only)')
    .option('--limit <n>', 'page size, 1-100 (CLOSED only, server default 20)', parseLimit);
  orderHistory.addCommand(
    addOutputOptions(list).action((options: ListOptions) =>
      printApiResult(
        {
          method: 'GET',
          path: '/api/v1/orders',
          query: {
            status: options.status,
            symbol: options.symbol,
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
    ),
  );

  const get = addAccountOption(
    new Command('get').description('Show one order in any status').argument('<orderId>', 'orderId'),
  );
  orderHistory.addCommand(
    addOutputOptions(get).action((orderId: string, options: GetOptions) =>
      printApiResult(
        {
          method: 'GET',
          path: `/api/v1/orders/${encodeURIComponent(orderId)}`,
          headers: accountHeader(options, deps),
        },
        options,
        deps,
      ),
    ),
  );

  return orderHistory;
}
