import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccountCommand, type AccountDeps, type Choice } from '../../src/commands/account.js';
import { createAssetCommand } from '../../src/commands/asset.js';
import { createOrderCommand, type OrderDeps } from '../../src/commands/order.js';
import { createOrderHistoryCommand } from '../../src/commands/order-history.js';
import { createOrderInfoCommand } from '../../src/commands/order-info.js';
import { createTransactionCommand } from '../../src/commands/transaction.js';
import { fakeHttp, json, type RecordedRequest } from '../support/fake-http.js';

let stateDir: string;
let defaultAccount: string | undefined;
let timeZone: string;
let picks: (Choice<unknown>[])[];
let confirmAnswer: boolean;
let prompts: string[];

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'toss-api-cmd-'));
  defaultAccount = undefined;
  timeZone = 'Asia/Seoul';
  picks = [];
  confirmAnswer = true;
  prompts = [];
});

afterEach(async () => {
  await rm(stateDir, { recursive: true, force: true });
});

const ACCOUNTS = [{ accountNo: '12345678901', accountSeq: 1, accountType: 'BROKERAGE' }];

function throwInsteadOfExit(command: Command): void {
  command.exitOverride().configureOutput({ writeErr: () => undefined });
  command.commands.forEach(throwInsteadOfExit);
}

async function run(
  create: (deps: AccountDeps & OrderDeps) => Command,
  args: string[],
  body: unknown,
  isTTY = true,
) {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const apiCalls: RecordedRequest[] = [];
  const http = fakeHttp((request) => {
    if (request.url.pathname === '/oauth2/token') {
      return json(200, { access_token: 'tok-1', token_type: 'Bearer', expires_in: 86400 });
    }
    apiCalls.push(request);
    return json(200, body);
  });
  const command = create({
    context: () => ({
      credentials: { clientId: 'client-1', clientSecret: 's3cr3t' },
      stateDir,
      now: () => new Date('2026-11-28T00:00:00.000Z'),
      http: http.deps,
    }),
    isTTY: () => isTTY,
    outputTimeZone: () => timeZone,
    cwd: () => stateDir,
    defaultAccount: () => defaultAccount,
    select: <T>(_message: string, choices: Choice<T>[]) => {
      picks.push(choices);
      const last = choices.at(-1);
      return last === undefined ? Promise.reject(new Error('no choices')) : Promise.resolve(last.value);
    },
    confirm: (message: string) => {
      prompts.push(message);
      return Promise.resolve(confirmAnswer);
    },
  });
  throwInsteadOfExit(command);
  await command.parseAsync(args, { from: 'user' });
  return { out: log.mock.calls.map((call) => String(call[0])).join('\n'), apiCalls };
}

describe('account', () => {
  it('prints $.result as a table on a TTY', async () => {
    const { out, apiCalls } = await run(createAccountCommand, [], { result: ACCOUNTS });

    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/accounts');
    expect(apiCalls[0]?.headers.authorization).toBe('Bearer tok-1');
    expect(out.split('\n')).toEqual([
      'accountNo    accountSeq  accountType',
      '-----------  ----------  -----------',
      '12345678901  1           BROKERAGE',
    ]);
  });

  it('prints JSON when stdout is not a TTY', async () => {
    const { out } = await run(createAccountCommand, [], { result: ACCOUNTS }, false);

    expect(JSON.parse(out)).toEqual(ACCOUNTS);
  });

  it('follows --format over the TTY default', async () => {
    const { out } = await run(createAccountCommand, ['--format', 'csv'], { result: ACCOUNTS });

    expect(out).toBe('accountNo,accountSeq,accountType\n12345678901,1,BROKERAGE');
  });

  it('rejects an unknown format and an empty --columns', async () => {
    await expect(run(createAccountCommand, ['--format', 'xml'], { result: [] })).rejects.toThrow(
      /Allowed choices/,
    );
    await expect(run(createAccountCommand, ['--columns', ','], { result: [] })).rejects.toThrow(
      /at least one column/,
    );
  });
});

describe('account --select-default-account', () => {
  const two = [...ACCOUNTS, { accountNo: '98765432109', accountSeq: 7, accountType: 'BROKERAGE' }];

  it('offers each account and saves the chosen accountSeq to .env', async () => {
    const { out } = await run(createAccountCommand, ['--select-default-account'], { result: two });

    expect(picks[0]?.map((choice) => choice.name)).toEqual([
      '12345678901 (BROKERAGE, accountSeq 1)',
      '98765432109 (BROKERAGE, accountSeq 7)',
    ]);
    const envFile = join(stateDir, '.env');
    expect(await readFile(envFile, 'utf8')).toBe("TOSS_INVEST_DEFAULT_ACCOUNT='7'\n");
    expect(out).toBe(`Saved TOSS_INVEST_DEFAULT_ACCOUNT=7 to ${envFile}`);
  });

  it('fails when the client has no accounts', async () => {
    await expect(
      run(createAccountCommand, ['--select-default-account'], { result: [] }),
    ).rejects.toThrow('No accounts found');
    expect(picks).toEqual([]);
  });
});

describe('asset', () => {
  const overview = {
    totalPurchaseAmount: { krw: '6500000' },
    items: [{ symbol: '005930', name: '삼성전자', quantity: '100' }],
  };

  it('sends the account header and symbol, and shows nested values as [object]', async () => {
    const { out, apiCalls } = await run(
      createAssetCommand,
      ['--account', '1', '--symbol', '005930', '--format', 'csv'],
      { result: overview },
    );

    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/holdings');
    expect(apiCalls[0]?.url.searchParams.get('symbol')).toBe('005930');
    expect(apiCalls[0]?.headers['x-tossinvest-account']).toBe('1');
    expect(out).toBe('totalPurchaseAmount,items\n[object],[object]');
  });

  it('applies --json-path and --columns', async () => {
    const { out } = await run(
      createAssetCommand,
      ['-a', '1', '--json-path', '$.items', '--columns', 'symbol, quantity', '--format', 'csv'],
      { result: overview },
    );

    expect(out).toBe('symbol,quantity\n005930,100');
  });

  it('uses the default account when --account is omitted', async () => {
    defaultAccount = '7';

    const { apiCalls } = await run(createAssetCommand, ['--format', 'json'], { result: overview });

    expect(apiCalls[0]?.headers['x-tossinvest-account']).toBe('7');
  });

  it('prefers --account over the default account', async () => {
    defaultAccount = '7';

    const { apiCalls } = await run(createAssetCommand, ['-a', '2', '--format', 'json'], { result: overview });

    expect(apiCalls[0]?.headers['x-tossinvest-account']).toBe('2');
  });

  it('explains how to set an account when there is none', async () => {
    await expect(run(createAssetCommand, [], { result: overview })).rejects.toThrow(
      '--select-default-account',
    );
  });

  it('rejects an account that is not a positive integer', async () => {
    await expect(run(createAssetCommand, ['--account', 'x'], { result: overview })).rejects.toThrow(
      /positive integer/,
    );
    defaultAccount = 'abc';
    await expect(run(createAssetCommand, [], { result: overview })).rejects.toThrow(
      "TOSS_INVEST_DEFAULT_ACCOUNT must be a positive integer, got 'abc'",
    );
  });
});

describe('transaction', () => {
  const page = {
    transactions: [{ transactionType: 'BUY', symbol: 'AAPL', quantity: '3', exchangeRate: '1386' }],
    nextCursor: 'c-2',
    hasNext: true,
  };

  it('sends the filters, page options and default account', async () => {
    defaultAccount = '7';

    const { apiCalls } = await run(
      createTransactionCommand,
      ['-t', 'buy, SELL', '--from', '2026-09-01', '--to', '2026-09-30', '--cursor', 'c-1', '--limit', '50'],
      { result: page },
    );

    const request = apiCalls[0];
    expect(request?.url.pathname).toBe('/api/v1/transactions');
    expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({
      transactionTypes: 'BUY,SELL',
      from: '2026-09-01',
      to: '2026-09-30',
      cursor: 'c-1',
      limit: '50',
    });
    expect(request?.headers['x-tossinvest-account']).toBe('7');
  });

  it('sends --from/--to as KST dates whatever TOSS_INVEST_TIMEZONE is', async () => {
    timeZone = 'America/New_York';

    const { apiCalls } = await run(
      createTransactionCommand,
      ['-a', '1', '--from', '2026-09-01', '--to', '2026-09-30'],
      { result: page },
    );

    expect(apiCalls[0]?.url.searchParams.get('from')).toBe('2026-09-01');
    expect(apiCalls[0]?.url.searchParams.get('to')).toBe('2026-09-30');
  });

  it('prints date-times in TOSS_INVEST_TIMEZONE and keeps calendar dates', async () => {
    timeZone = 'America/New_York';
    const row = { transactionTime: '2026-10-01T06:30:00+09:00', settlementDate: '2026-10-02' };

    const { out } = await run(
      createTransactionCommand,
      ['-a', '1', '--json-path', '$.transactions', '--format', 'csv'],
      { result: { ...page, transactions: [row] } },
    );

    expect(out).toBe('transactionTime,settlementDate\n2026-09-30T17:30:00-04:00,2026-10-02');
  });

  it('omits filters that are not given', async () => {
    const { apiCalls } = await run(createTransactionCommand, ['-a', '1'], { result: page });

    expect(apiCalls[0]?.url.search).toBe('');
  });

  it('lists transactions with --json-path', async () => {
    const { out } = await run(
      createTransactionCommand,
      ['-a', '1', '--json-path', '$.transactions', '--format', 'csv'],
      { result: page },
    );

    expect(out).toBe('transactionType,symbol,quantity,exchangeRate\nBUY,AAPL,3,1386');
  });

  it('rejects bad options before calling the API', async () => {
    const bad = [
      [['-t', 'BUY,NOPE'], "unknown type 'NOPE'"],
      [['--from', '2026-9-1'], 'date like'],
      [['--limit', '101'], '1 to 100'],
    ] as const;
    for (const [args, message] of bad) {
      await expect(run(createTransactionCommand, ['-a', '1', ...args], { result: page })).rejects.toThrow(
        message,
      );
    }
  });
});

describe('order-history', () => {
  it('lists orders with the status, filters and page options', async () => {
    const { apiCalls } = await run(
      createOrderHistoryCommand,
      ['list', '-a', '1', '--status', 'closed', '-s', 'AAPL', '--from', '2026-09-01', '--limit', '5'],
      { result: { orders: [], nextCursor: null, hasNext: false } },
    );

    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/orders');
    expect(Object.fromEntries(apiCalls[0]?.url.searchParams ?? [])).toEqual({
      status: 'CLOSED',
      symbol: 'AAPL',
      from: '2026-09-01',
      limit: '5',
    });
  });

  it('requires a known --status', async () => {
    await expect(run(createOrderHistoryCommand, ['list', '-a', '1'], { result: {} })).rejects.toThrow(
      '--status',
    );
    await expect(
      run(createOrderHistoryCommand, ['list', '-a', '1', '--status', 'done'], { result: {} }),
    ).rejects.toThrow('OPEN, CLOSED');
  });

  it('gets one order by orderId', async () => {
    const { apiCalls } = await run(createOrderHistoryCommand, ['get', 'ab/c', '-a', '1'], {
      result: { orderId: 'ab/c' },
    });

    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/orders/ab%2Fc');
  });
});

describe('order-info', () => {
  it('sends the currency for buying-power', async () => {
    const { apiCalls } = await run(createOrderInfoCommand, ['buying-power', '-a', '1', '-c', 'usd'], {
      result: {},
    });

    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/buying-power');
    expect(apiCalls[0]?.url.searchParams.get('currency')).toBe('USD');
  });

  it('sends the symbol for sellable-quantity', async () => {
    const { apiCalls } = await run(
      createOrderInfoCommand,
      ['sellable-quantity', '-a', '1', '-s', '005930'],
      { result: {} },
    );

    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/sellable-quantity');
    expect(apiCalls[0]?.url.searchParams.get('symbol')).toBe('005930');
  });

  it('prints commissions as rows', async () => {
    const { out, apiCalls } = await run(createOrderInfoCommand, ['commissions', '-a', '1', '--format', 'csv'], {
      result: [{ market: 'KR', rate: '0.00015' }],
    });

    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/commissions');
    expect(out).toBe('market,rate\nKR,0.00015');
  });
});

describe('order', () => {
  const created = { result: { orderId: 'o-1', clientOrderId: null } };

  it('asks before placing an order and sends the body', async () => {
    const { out, apiCalls } = await run(
      createOrderCommand,
      ['create', '-a', '1', '-s', '005930', '--side', 'buy', '--type', 'limit', '-q', '10', '-p', '70000', '--format', 'csv'],
      created,
    );

    expect(prompts).toEqual(['BUY 10 005930 at LIMIT 70000 on accountSeq 1. Send?']);
    expect(apiCalls[0]?.method).toBe('POST');
    expect(apiCalls[0]?.url.pathname).toBe('/api/v1/orders');
    expect(JSON.parse(apiCalls[0]?.body ?? '')).toEqual({
      symbol: '005930',
      side: 'BUY',
      orderType: 'LIMIT',
      quantity: '10',
      price: '70000',
    });
    expect(out).toBe('orderId,clientOrderId\no-1,');
  });

  it('sends nothing when the confirmation is declined', async () => {
    confirmAnswer = false;

    const { out, apiCalls } = await run(createOrderCommand, ['cancel', 'o-1', '-a', '1'], created);

    expect(apiCalls).toEqual([]);
    expect(out).toBe('Not sent.');
  });

  it('skips the confirmation with --yes', async () => {
    const { apiCalls } = await run(
      createOrderCommand,
      ['create', '-a', '1', '-s', 'AAPL', '--side', 'buy', '--type', 'market', '--amount', '100', '--yes'],
      created,
    );

    expect(prompts).toEqual([]);
    expect(JSON.parse(apiCalls[0]?.body ?? '')).toEqual({
      symbol: 'AAPL',
      side: 'BUY',
      orderType: 'MARKET',
      orderAmount: '100',
    });
  });

  it('modifies and cancels by orderId', async () => {
    const modify = await run(
      createOrderCommand,
      ['modify', 'o-1', '-a', '1', '--type', 'limit', '-p', '71000', '-q', '15', '-y'],
      { result: { orderId: 'o-2' } },
    );
    const cancel = await run(createOrderCommand, ['cancel', 'o-2', '-a', '1', '-y'], {
      result: { orderId: 'o-3' },
    });

    expect(modify.apiCalls[0]?.url.pathname).toBe('/api/v1/orders/o-1/modify');
    expect(JSON.parse(modify.apiCalls[0]?.body ?? '')).toEqual({
      orderType: 'LIMIT',
      quantity: '15',
      price: '71000',
    });
    expect(cancel.apiCalls[0]?.url.pathname).toBe('/api/v1/orders/o-2/cancel');
    expect(cancel.apiCalls[0]?.body).toBe('{}');
  });

  it('rejects an inconsistent order before asking or calling the API', async () => {
    const base = ['create', '-a', '1', '-s', '005930', '--side', 'buy'];
    const bad = [
      [['--type', 'limit', '-p', '70000'], 'exactly one of --quantity and --amount'],
      [['--type', 'limit', '-q', '1', '--amount', '5', '-p', '1'], 'exactly one'],
      [['--type', 'limit', '-q', '1'], '--price is required'],
      [['--type', 'market', '-q', '1', '-p', '1'], '--price is not allowed'],
      [['--type', 'stop', '-q', '1'], 'LIMIT, MARKET'],
      [['--type', 'market', '-q', '-1'], 'must be a number'],
    ] as const;
    for (const [args, message] of bad) {
      await expect(run(createOrderCommand, [...base, ...args], created)).rejects.toThrow(message);
    }
    expect(prompts).toEqual([]);
  });
});
