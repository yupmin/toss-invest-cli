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
import { enumParser, parseLimit } from './options.js';

const STATUSES = ['OPEN', 'CLOSED'] as const;

interface ListOptions extends OutputOptions, AccountOption {
  status: string;
  symbol?: string;
  cursor?: string;
  limit?: number;
}

export function createConditionalOrderHistoryCommand(
  deps: AccountScopedDeps = defaultAccountScopedDeps,
): Command {
  const list = addAccountOption(
    new Command('list').description(
      'List one page of conditional orders, including those made in the Toss app',
    ),
  )
    .requiredOption(
      '--status <status>',
      'OPEN (watching, paused, ordering) or CLOSED (completed, expired)',
      enumParser(STATUSES),
    )
    .option('-s, --symbol <symbol>', 'only this symbol (e.g. 005930, AAPL)')
    .option('--cursor <cursor>', 'nextCursor of the previous page')
    .option('--limit <n>', 'page size, 1-100 (server default 20)', parseLimit);
  addOutputOptions(list).action((options: ListOptions) =>
    printApiResult(
      {
        method: 'GET',
        path: '/api/v1/conditional-orders',
        query: {
          status: options.status,
          symbol: options.symbol,
          cursor: options.cursor,
          limit: options.limit,
        },
        headers: accountHeader(options, deps),
      },
      options,
      deps,
    ),
  );

  const get = addAccountOption(
    new Command('get')
      .description('Show one conditional order in any status')
      .argument('<conditionalOrderId>', 'conditionalOrderId'),
  );
  addOutputOptions(get).action((id: string, options: OutputOptions & AccountOption) =>
    printApiResult(
      {
        method: 'GET',
        path: `/api/v1/conditional-orders/${encodeURIComponent(id)}`,
        headers: accountHeader(options, deps),
      },
      options,
      deps,
    ),
  );

  return new Command('conditional-order-history')
    .description('Look up conditional orders of an account')
    .addCommand(list)
    .addCommand(get);
}
