import { Command, InvalidArgumentError, Option } from 'commander';
import { callApi, createApiContext, type ApiContext } from '../auth/client.js';
import { loadEnvFile, maskSecret, writeEnv } from '../config/env.js';
import {
  DEFAULT_COOLDOWN_SECONDS,
  defaultRuleName,
  MAX_SUBSCRIPTIONS,
  marketOf,
  OPERATORS,
  RULE_TYPES,
  ruleProblem,
  type Operator,
  type RuleType,
} from '../serve/domain.js';
import { bearerToken, classify, grokBotWebhook, postWebhook, WEBHOOK_KEY_ENV, WEBHOOK_URL_ENV, webhookUrlProblem } from '../serve/outbox.js';
import { AlertStore, type SymbolRow } from '../serve/store.js';
import { uuidv7 } from '../serve/uuid.js';
import { addOutputOptions, formatResult, type OutputOptions } from '../output/format.js';
import { alertDbPath, serve, type DbOption } from './serve.js';

export interface AlertDeps {
  cwd: () => string;
  isTTY: () => boolean;
  context: () => ApiContext;
  env: NodeJS.ProcessEnv;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
}

const defaultDeps: AlertDeps = {
  cwd: () => process.cwd(),
  isTTY: () => process.stdout.isTTY,
  context: () => createApiContext(process.cwd()),
  env: process.env,
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
};

interface StockInfo {
  symbol: string;
  name: string;
  market: string;
  currency: string;
  status: string;
}

function parseSymbol(value: string): string {
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z0-9.]+$/.test(symbol)) {
    throw new InvalidArgumentError('use only letters, digits and dots.');
  }
  return symbol;
}

function parseName(value: string): string {
  const name = value.trim();
  if (name === '') {
    throw new InvalidArgumentError('must not be empty.');
  }
  return name;
}

function parseFlag(value: string): boolean {
  if (value === '1') {
    return true;
  }
  if (value === '0') {
    return false;
  }
  throw new InvalidArgumentError('must be 0 or 1.');
}

function parseNumber(value: string): number {
  const number = Number(value);
  if (value.trim() === '' || !Number.isFinite(number)) {
    throw new InvalidArgumentError('must be a number.');
  }
  return number;
}

function parseWhole(value: string): number {
  const number = parseNumber(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new InvalidArgumentError('must be a whole number of 0 or more.');
  }
  return number;
}

function dbOption(command: Command): Command {
  return command.option('--db <path>', 'SQLite database (default: .state-dir/market-alert.db)');
}

export function createAlertCommand(deps: AlertDeps = defaultDeps): Command {
  const alert = new Command('alert').description(
    'Watch real-time trades and send price alerts to the Grok Bot webhook',
  );

  const withStore = <T>(options: DbOption, fn: (store: AlertStore) => T): T => {
    const store = new AlertStore(alertDbPath(deps.cwd(), options.db));
    try {
      return fn(store);
    } finally {
      store.close();
    }
  };

  const symbolIn = (store: AlertStore, symbol: string): SymbolRow => {
    const row = store.findSymbol(symbol);
    if (row === undefined) {
      throw new Error(`${symbol} is not added. Add it with alert add-symbol ${symbol}.`);
    }
    return row;
  };

  dbOption(alert.command('serve'))
    .description('Watch the symbols over the Toss WebSocket and send alerts until stopped')
    .action(serve);

  addOutputOptions(dbOption(alert.command('list-symbol')))
    .description('List the symbols with their alert counts')
    .action((options: OutputOptions & DbOption) => {
      const rows = withStore(options, (store) => store.symbols());
      console.log(formatResult(rows, options, deps.isTTY()));
    });

  dbOption(alert.command('add-symbol'))
    .description('Look the symbol up on Toss and add it, or update it if it is already added')
    .argument('<symbol>', 'stock code, such as NVDA or 005930', parseSymbol)
    .option('--enabled <0|1>', 'whether serve watches the symbol', parseFlag, true)
    .action(async (symbol: string, options: DbOption & { enabled: boolean }) => {
      const response = await callApi<{ result: StockInfo[] }>(
        { method: 'GET', path: '/api/v1/stocks', query: { symbols: symbol } },
        deps.context(),
      );
      const stock = response.result.find((item) => item.symbol.toUpperCase() === symbol);
      if (stock === undefined) {
        throw new Error(`${symbol} is not a Toss stock code.`);
      }
      const market = marketOf(stock.market);
      if (market === undefined) {
        throw new Error(`${symbol} trades on ${stock.market}, which serve cannot watch.`);
      }
      if (stock.status === 'DELISTED') {
        throw new Error(`${symbol} is delisted.`);
      }

      const record = { symbol: stock.symbol, name: stock.name, market, currency: stock.currency, enabled: options.enabled };
      const result = withStore(options, (store) => {
        const others = store.symbols().filter((row) => row.enabled && row.symbol !== record.symbol);
        if (record.enabled && others.length >= MAX_SUBSCRIPTIONS) {
          throw new Error(`At most ${String(MAX_SUBSCRIPTIONS)} symbols can be enabled. Disable or remove one first.`);
        }
        return store.saveSymbol(record);
      });
      console.log(
        `${result === 'added' ? 'Added' : 'Updated'} ${record.symbol} (${record.name}, ${record.market}, ${record.currency}, ${record.enabled ? 'enabled' : 'disabled'})`,
      );
    });

  dbOption(alert.command('remove-symbol'))
    .description('Delete the symbol with its alerts and their history (to pause it, use add-symbol --enabled 0)')
    .argument('<symbol>', 'stock code', parseSymbol)
    .action((symbol: string, options: DbOption) => {
      const removed = withStore(options, (store) => {
        const row = symbolIn(store, symbol);
        store.removeSymbol(row.id);
        return row;
      });
      console.log(`Removed ${symbol} and its ${String(removed.alerts)} alert(s)`);
    });

  addOutputOptions(dbOption(alert.command('list-alert')))
    .description("List the symbol's alerts with their IDs")
    .argument('<symbol>', 'stock code', parseSymbol)
    .action((symbol: string, options: OutputOptions & DbOption) => {
      const rows = withStore(options, (store) => store.listRules(symbolIn(store, symbol).id));
      console.log(formatResult(rows, options, deps.isTTY()));
    });

  dbOption(alert.command('add-alert'))
    .description('Add an alert rule to the symbol')
    .argument('<symbol>', 'stock code', parseSymbol)
    .addOption(
      new Option('--type <type>', 'PRICE: price level, PERCENT_CHANGE: change over a window, DAILY_CHANGE: change from the previous close, TRAILING_DROP: change from the day high')
        .choices(RULE_TYPES)
        .makeOptionMandatory(),
    )
    .addOption(new Option('--operator <operator>', 'GTE fires at or above the threshold, LTE at or below').choices(OPERATORS).makeOptionMandatory())
    .requiredOption('--threshold <number>', 'price for PRICE, percent for the others (e.g. -3)', parseNumber)
    .option('--window-seconds <seconds>', 'window of PERCENT_CHANGE, up to 3600', parseWhole)
    .option('--cooldown-seconds <seconds>', 'quiet time after an alert', parseWhole, DEFAULT_COOLDOWN_SECONDS)
    .option('--name <name>', 'name shown in the alert (default: symbol, type, operator and threshold)', parseName)
    .action(
      (
        symbol: string,
        options: DbOption & {
          type: RuleType;
          operator: Operator;
          threshold: number;
          windowSeconds?: number;
          cooldownSeconds: number;
          name?: string;
        },
      ) => {
        const input = {
          type: options.type,
          operator: options.operator,
          threshold: options.threshold,
          windowSeconds: options.windowSeconds,
          cooldownSeconds: options.cooldownSeconds,
        };
        const problem = ruleProblem(input);
        if (problem !== undefined) {
          throw new Error(`Alert not added: ${problem}.`);
        }
        const name = options.name ?? defaultRuleName(symbol, input);
        const id = withStore(options, (store) => store.addRule(symbolIn(store, symbol).id, name, input));
        console.log(`Added alert ${String(id)} to ${symbol}: ${name}`);
      },
    );

  dbOption(alert.command('remove-alert'))
    .description('Delete an alert rule of the symbol with its history')
    .argument('<symbol>', 'stock code', parseSymbol)
    .requiredOption('--id <id>', 'alert ID from list-alert', parseWhole)
    .action((symbol: string, options: DbOption & { id: number }) => {
      const removed = withStore(options, (store) => store.removeRule(symbolIn(store, symbol).id, options.id));
      if (!removed) {
        throw new Error(`${symbol} has no alert ${String(options.id)}. See alert list-alert ${symbol}.`);
      }
      console.log(`Removed alert ${String(options.id)} from ${symbol}`);
    });

  alert
    .command('update-grok-bot-webhook')
    .description(`Save the Grok Bot webhook URL, key or both to .env (${WEBHOOK_URL_ENV}, ${WEBHOOK_KEY_ENV})`)
    .option('--url <url>', 'webhook URL (https)')
    .option('--key <key>', 'webhook key, or the "Authorization: Bearer <key>" header Grok Bot shows')
    .action((options: { url?: string; key?: string }) => {
      if (options.url === undefined && options.key === undefined) {
        throw new InvalidArgumentError('give --url, --key or both.');
      }
      const url = options.url?.trim();
      const urlProblem = url === undefined ? undefined : webhookUrlProblem(url);
      if (urlProblem !== undefined) {
        throw new Error(urlProblem);
      }
      const key = options.key === undefined ? undefined : bearerToken(options.key);
      if (options.key !== undefined && key === undefined) {
        throw new Error('The key is empty.');
      }
      // writeEnv removes a key set to undefined, so pass only the given ones.
      const path = writeEnv(deps.cwd(), {
        ...(url === undefined ? {} : { [WEBHOOK_URL_ENV]: url }),
        ...(key === undefined ? {} : { [WEBHOOK_KEY_ENV]: key }),
      });
      if (url !== undefined) {
        console.log(`${WEBHOOK_URL_ENV}=${url}`);
      }
      if (key !== undefined) {
        console.log(`${WEBHOOK_KEY_ENV}=${maskSecret(key)}`);
      }
      console.log(`Saved to ${path}. Restart alert serve to use it.`);
    });

  alert
    .command('test-grok-bot-webhook')
    .description('Send a test event to the Grok Bot webhook and show the response')
    .action(async () => {
      loadEnvFile(deps.cwd());
      const webhook = grokBotWebhook(deps.env);
      if (webhook === undefined) {
        throw new Error(`${WEBHOOK_URL_ENV} is not set. Run alert update-grok-bot-webhook.`);
      }
      const now = deps.now();
      const eventId = uuidv7(now);
      const body = JSON.stringify({
        eventId,
        eventType: 'TEST',
        provider: 'tossinvest',
        message: 'Test event from toss-invest-cli alert test-grok-bot-webhook',
        timestamp: new Date(now).toISOString(),
      });
      const result = classify(await postWebhook(deps.fetch, webhook, eventId, body));
      if (result.kind !== 'success') {
        throw new Error(`Grok Bot webhook failed: ${result.error}`);
      }
      console.log(`Grok Bot webhook answered HTTP ${String(result.httpStatus)} (event ${eventId})`);
    });

  return alert;
}
