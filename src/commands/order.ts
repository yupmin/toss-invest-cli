import { confirm } from '@inquirer/prompts';
import { Command } from 'commander';
import type { ApiRequest } from '../http/send.js';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import {
  accountHeader,
  addAccountOption,
  defaultAccountScopedDeps,
  type AccountOption,
  type AccountScopedDeps,
} from './account-option.js';
import { printApiResult } from './api-command.js';
import { enumParser, parseDecimal } from './options.js';

const SIDES = ['BUY', 'SELL'] as const;
const ORDER_TYPES = ['LIMIT', 'MARKET'] as const;
const TIMES_IN_FORCE = ['DAY', 'CLS', 'OPG'] as const;

export interface OrderDeps extends AccountScopedDeps {
  confirm: (message: string) => Promise<boolean>;
}

const defaultDeps: OrderDeps = {
  ...defaultAccountScopedDeps,
  confirm: (message) => {
    if (!process.stdin.isTTY) {
      return Promise.reject(new Error('Cannot ask for confirmation without a terminal. Pass --yes.'));
    }
    return confirm({ message, default: false });
  },
};

interface MutationOptions extends OutputOptions, AccountOption {
  yes?: boolean;
}

interface CreateOptions extends MutationOptions {
  symbol: string;
  side: string;
  type: string;
  quantity?: string;
  amount?: string;
  price?: string;
  timeInForce?: string;
  clientOrderId?: string;
  confirmHighValue?: boolean;
}

interface ModifyOptions extends MutationOptions {
  type: string;
  quantity?: string;
  price?: string;
  confirmHighValue?: boolean;
}

function withYesAndOutput(command: Command): Command {
  return addOutputOptions(command.option('-y, --yes', 'send without asking for confirmation'));
}

function checkPrice(type: string, price: string | undefined): void {
  if (type === 'LIMIT' && price === undefined) throw new Error('--price is required for a LIMIT order.');
  if (type === 'MARKET' && price !== undefined) throw new Error('--price is not allowed for a MARKET order.');
}

function describe(type: string, price: string | undefined): string {
  return price === undefined ? type : `${type} ${price}`;
}

async function send(
  summary: string,
  request: ApiRequest & { headers: Record<string, string> },
  options: MutationOptions,
  deps: OrderDeps,
): Promise<void> {
  const account = request.headers['X-Tossinvest-Account'] ?? '';
  if (options.yes !== true && !(await deps.confirm(`${summary} on accountSeq ${account}. Send?`))) {
    console.log('Not sent.');
    return;
  }
  await printApiResult(request, options, deps);
}

const ORDER_ID = 'orderId from `order create` or `order-history list`';

export function createOrderCommand(deps: OrderDeps = defaultDeps): Command {
  const create = addAccountOption(new Command('create').description('Place a buy or sell order'))
    .requiredOption('-s, --symbol <symbol>', 'symbol (e.g. 005930, AAPL)')
    .requiredOption('--side <side>', 'BUY or SELL', enumParser(SIDES))
    .requiredOption('--type <type>', 'LIMIT or MARKET', enumParser(ORDER_TYPES))
    .option('-q, --quantity <n>', 'shares; a fraction only for a US MARKET SELL', parseDecimal)
    .option('--amount <usd>', 'dollars to spend instead of --quantity (US MARKET only)', parseDecimal)
    .option('-p, --price <price>', 'limit price (LIMIT only; KRW integer or USD)', parseDecimal)
    .option('--time-in-force <tif>', 'DAY (default), CLS (US LIMIT) or OPG (KR)', enumParser(TIMES_IN_FORCE))
    .option('--client-order-id <id>', 'idempotency key, valid for 10 minutes')
    .option('--confirm-high-value', 'required for orders of 100,000,000 KRW or more');
  withYesAndOutput(create).action((options: CreateOptions) => {
    if ((options.quantity === undefined) === (options.amount === undefined)) {
      throw new Error('Give exactly one of --quantity and --amount.');
    }
    checkPrice(options.type, options.price);
    const size = options.quantity ?? `$${options.amount ?? ''}`;
    const tif = options.timeInForce === undefined ? '' : ` ${options.timeInForce}`;
    return send(
      `${options.side} ${size} ${options.symbol} at ${describe(options.type, options.price)}${tif}`,
      {
        method: 'POST',
        path: '/api/v1/orders',
        headers: accountHeader(options, deps),
        json: {
          clientOrderId: options.clientOrderId,
          symbol: options.symbol,
          side: options.side,
          orderType: options.type,
          timeInForce: options.timeInForce,
          quantity: options.quantity,
          orderAmount: options.amount,
          price: options.price,
          confirmHighValueOrder: options.confirmHighValue,
        },
      },
      options,
      deps,
    );
  });

  const modify = addAccountOption(
    new Command('modify').description('Change the price or quantity of an open order'),
  )
    .argument('<orderId>', ORDER_ID)
    .requiredOption('--type <type>', 'LIMIT or MARKET', enumParser(ORDER_TYPES))
    .option('-q, --quantity <n>', 'new quantity; required for KR, not allowed for US', parseDecimal)
    .option('-p, --price <price>', 'new limit price (LIMIT only)', parseDecimal)
    .option('--confirm-high-value', 'required for orders of 100,000,000 KRW or more');
  withYesAndOutput(modify).action((orderId: string, options: ModifyOptions) => {
    checkPrice(options.type, options.price);
    const size = options.quantity === undefined ? '' : `, quantity ${options.quantity}`;
    return send(
      `Modify order ${orderId} to ${describe(options.type, options.price)}${size}`,
      {
        method: 'POST',
        path: `/api/v1/orders/${encodeURIComponent(orderId)}/modify`,
        headers: accountHeader(options, deps),
        json: {
          orderType: options.type,
          quantity: options.quantity,
          price: options.price,
          confirmHighValueOrder: options.confirmHighValue,
        },
      },
      options,
      deps,
    );
  });

  const cancel = addAccountOption(
    new Command('cancel').description('Cancel an open order'),
  ).argument('<orderId>', ORDER_ID);
  withYesAndOutput(cancel).action((orderId: string, options: MutationOptions) =>
    send(
      `Cancel order ${orderId}`,
      {
        method: 'POST',
        path: `/api/v1/orders/${encodeURIComponent(orderId)}/cancel`,
        headers: accountHeader(options, deps),
        json: {},
      },
      options,
      deps,
    ),
  );

  return new Command('order')
    .description('Place, modify and cancel orders')
    .addCommand(create)
    .addCommand(modify)
    .addCommand(cancel);
}
