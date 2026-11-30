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
import { enumParser, parseDate, parseDecimal } from './options.js';

const GROUP_TYPES = ['SINGLE', 'OCO', 'OTO'] as const;
const LEGS = ['first', 'second'] as const;
type Leg = (typeof LEGS)[number];

interface GroupOptions extends MutationOptions {
  type: string;
  quantity: string;
  orderType: string;
  expireDate: string;
  firstSide?: string;
  firstTrigger?: string;
  firstPrice?: string;
  secondSide?: string;
  secondTrigger?: string;
  secondPrice?: string;
  confirmHighValue?: boolean;
}

interface CreateOptions extends GroupOptions {
  symbol: string;
  clientOrderId?: string;
}

interface Condition {
  orderSide: string;
  triggerPrice: string;
  orderPrice: string | undefined;
}

const ID = 'conditionalOrderId from `conditional-order create` or `conditional-order-history list`';

function addGroupOptions(command: Command): Command {
  command
    .requiredOption('--type <type>', 'SINGLE, OCO (two SELLs) or OTO (BUY, then SELL)', enumParser(GROUP_TYPES))
    .requiredOption('-q, --quantity <n>', 'shares, shared by both conditions', parseDecimal)
    .requiredOption('--order-type <type>', 'LIMIT or MARKET (OCO and OTO: LIMIT only)', enumParser(ORDER_TYPES))
    .requiredOption('--expire-date <date>', 'last day to watch, within a year (e.g. 2026-12-31)', parseDate);
  for (const leg of LEGS) {
    const note = leg === 'second' ? ', OCO and OTO only' : '';
    command
      .option(`--${leg}-side <side>`, `BUY or SELL when the ${leg} condition triggers${note}`, enumParser(SIDES))
      .option(`--${leg}-trigger <price>`, `price that triggers the ${leg} condition`, parseDecimal)
      .option(`--${leg}-price <price>`, `limit price of the ${leg} order (LIMIT only)`, parseDecimal);
  }
  return command.option('--confirm-high-value', 'required for orders of 100,000,000 KRW or more');
}

function condition(options: GroupOptions, leg: Leg): Condition | undefined {
  const side = options[`${leg}Side`];
  const trigger = options[`${leg}Trigger`];
  const price = options[`${leg}Price`];
  if (side === undefined && trigger === undefined && price === undefined) {
    return undefined;
  }
  if (side === undefined || trigger === undefined) {
    throw new Error(`Give both --${leg}-side and --${leg}-trigger.`);
  }
  checkPrice(options.orderType, price, `--${leg}-price`);
  return { orderSide: side, triggerPrice: trigger, orderPrice: price };
}

function groupBody(options: GroupOptions) {
  const first = condition(options, 'first');
  const second = condition(options, 'second');
  if (first === undefined) {
    throw new Error('Give --first-side and --first-trigger.');
  }
  if (options.type === 'SINGLE' && second !== undefined) {
    throw new Error('A SINGLE conditional order has no --second-* options.');
  }
  if (options.type !== 'SINGLE' && second === undefined) {
    throw new Error(`An ${options.type} conditional order needs --second-side and --second-trigger.`);
  }
  return {
    type: options.type,
    quantity: options.quantity,
    orderType: options.orderType,
    expireDate: options.expireDate,
    first,
    second,
    confirmHighValueOrder: options.confirmHighValue,
  };
}

function describe(body: ReturnType<typeof groupBody>): string {
  const legs = [body.first, body.second]
    .filter((leg) => leg !== undefined)
    .map((leg) => {
      const price = leg.orderPrice === undefined ? '' : ` at ${leg.orderPrice}`;
      return `${leg.orderSide} when ${leg.triggerPrice}${price}`;
    });
  return `${body.type} ${body.orderType} ${body.quantity}: ${legs.join(', then ')}, until ${body.expireDate}`;
}

export function createConditionalOrderCommand(deps: MutationDeps = defaultMutationDeps): Command {
  const create = addGroupOptions(
    addAccountOption(
      new Command('create').description('Watch a price and order when it is reached'),
    ).requiredOption('-s, --symbol <symbol>', 'symbol (e.g. 005930, AAPL)'),
  ).option('--client-order-id <id>', 'idempotency key');
  withYesAndOutput(create).action((options: CreateOptions) => {
    const body = groupBody(options);
    return sendConfirmed(
      `Conditional ${options.symbol} ${describe(body)}`,
      {
        method: 'POST',
        path: '/api/v1/conditional-orders',
        headers: accountHeader(options, deps),
        json: { symbol: options.symbol, clientOrderId: options.clientOrderId, ...body },
      },
      options,
      deps,
    );
  });

  const modify = addGroupOptions(
    addAccountOption(
      new Command('modify').description(
        'Replace a WATCHING or PAUSED conditional order; the result has a new conditionalOrderId',
      ),
    ).argument('<conditionalOrderId>', ID),
  );
  withYesAndOutput(modify).action((id: string, options: GroupOptions) => {
    const body = groupBody(options);
    return sendConfirmed(
      `Replace conditional order ${id} with ${describe(body)}`,
      {
        method: 'POST',
        path: `/api/v1/conditional-orders/${encodeURIComponent(id)}/modify`,
        headers: accountHeader(options, deps),
        json: body,
      },
      options,
      deps,
    );
  });

  const cancel = addAccountOption(
    new Command('cancel').description('Cancel a conditional order (an order it already placed stays)'),
  ).argument('<conditionalOrderId>', ID);
  withYesAndOutput(cancel).action((id: string, options: MutationOptions) =>
    sendConfirmed(
      `Cancel conditional order ${id}`,
      {
        method: 'DELETE',
        path: `/api/v1/conditional-orders/${encodeURIComponent(id)}`,
        headers: accountHeader(options, deps),
      },
      options,
      deps,
    ),
  );

  return new Command('conditional-order')
    .description('Create, modify and cancel conditional orders')
    .addCommand(create)
    .addCommand(modify)
    .addCommand(cancel);
}
