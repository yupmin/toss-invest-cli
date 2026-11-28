import { Command } from 'commander';
import { accountHeader, addAccountOption } from './account-option.js';
import {
  checkPrice,
  defaultMutationDeps,
  ORDER_TYPES,
  sendConfirmed,
  SIDES,
  withYesAndOutput,
  type MutationDeps,
  type MutationOptions,
} from './mutation.js';
import { enumParser, parseDecimal } from './options.js';

const TIMES_IN_FORCE = ['DAY', 'CLS', 'OPG'] as const;

interface CreateOptions extends MutationOptions {
  symbol: string;
  side: string;
  orderType: string;
  quantity?: string;
  amount?: string;
  price?: string;
  timeInForce?: string;
  clientOrderId?: string;
  confirmHighValue?: boolean;
}

interface ModifyOptions extends MutationOptions {
  orderType: string;
  quantity?: string;
  price?: string;
  confirmHighValue?: boolean;
}

function describe(type: string, price: string | undefined): string {
  return price === undefined ? type : `${type} ${price}`;
}

const ORDER_ID = 'orderId from `order create` or `order-history list`';

export function createOrderCommand(deps: MutationDeps = defaultMutationDeps): Command {
  const create = addAccountOption(new Command('create').description('Place a buy or sell order'))
    .requiredOption('-s, --symbol <symbol>', 'symbol (e.g. 005930, AAPL)')
    .requiredOption('--side <side>', 'BUY or SELL', enumParser(SIDES))
    .requiredOption('--order-type <type>', 'LIMIT or MARKET', enumParser(ORDER_TYPES))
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
    checkPrice(options.orderType, options.price, '--price');
    const size = options.quantity ?? `$${options.amount ?? ''}`;
    const tif = options.timeInForce === undefined ? '' : ` ${options.timeInForce}`;
    return sendConfirmed(
      `${options.side} ${size} ${options.symbol} at ${describe(options.orderType, options.price)}${tif}`,
      {
        method: 'POST',
        path: '/api/v1/orders',
        headers: accountHeader(options, deps),
        json: {
          clientOrderId: options.clientOrderId,
          symbol: options.symbol,
          side: options.side,
          orderType: options.orderType,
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
    .requiredOption('--order-type <type>', 'LIMIT or MARKET', enumParser(ORDER_TYPES))
    .option('-q, --quantity <n>', 'new quantity; required for KR, not allowed for US', parseDecimal)
    .option('-p, --price <price>', 'new limit price (LIMIT only)', parseDecimal)
    .option('--confirm-high-value', 'required for orders of 100,000,000 KRW or more');
  withYesAndOutput(modify).action((orderId: string, options: ModifyOptions) => {
    checkPrice(options.orderType, options.price, '--price');
    const size = options.quantity === undefined ? '' : `, quantity ${options.quantity}`;
    return sendConfirmed(
      `Modify order ${orderId} to ${describe(options.orderType, options.price)}${size}`,
      {
        method: 'POST',
        path: `/api/v1/orders/${encodeURIComponent(orderId)}/modify`,
        headers: accountHeader(options, deps),
        json: {
          orderType: options.orderType,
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
    sendConfirmed(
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
