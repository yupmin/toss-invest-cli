import { existsSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommanderError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openBrokerageRepository, withBrokerageRepository } from '../../src/brokerage/repository.js';
import { createBrokerageCommand } from '../../src/commands/brokerage.js';
import { loadBrokerageOutputTimeZone } from '../../src/config/env.js';
import { createSqliteFile, type DatabaseConfig } from '../../src/database/config.js';
import { formatIso } from '../../src/time/timezone.js';
import { fakeHttp, json } from '../support/fake-http.js';

let dir: string;
let database: DatabaseConfig;
/** False makes the API context throw, as it does when .env has no credentials. */
let hasCredentials: boolean;

async function generate(): Promise<void> {
  await withBrokerageRepository(
    () => openBrokerageRepository(database, { create: true }),
    (repository) => repository.generateSchema(),
  );
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-brokerage-'));
  // The CLI creates it before every command; the token cache lives there.
  await mkdir(join(dir, '.state-dir'));
  database = { kind: 'sqlite', path: join(dir, 'accounts.sqlite') };
  stockLookups = [];
  hasCredentials = true;
  await generate();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Symbols the fake stocks API knows; it leaves out the rest, as the real one does. */
const LISTED = ['005930', '000660', 'AAPL', 'TSLA', 'NVDA'];
let stockLookups: string[];

const http = fakeHttp((request) => {
  if (request.url.pathname === '/oauth2/token') {
    return json(200, { access_token: 'tok-1', token_type: 'Bearer', expires_in: 86400 });
  }
  const asked = request.url.searchParams.get('symbols') ?? '';
  stockLookups.push(asked);
  if (!/^[A-Za-z0-9.,-]+$/.test(asked)) {
    return json(400, { error: { code: 'invalid-request', message: 'invalid symbols' } });
  }
  const result = asked
    .split(',')
    .flatMap((code) => LISTED.filter((symbol) => symbol === code.toUpperCase()))
    .map((symbol) => ({ symbol, name: `name of ${symbol}` }));
  return json(200, { result });
});

async function run(args: string[], isTTY = false) {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockClear().mockImplementation(() => undefined);
  const command = createBrokerageCommand({
    isTTY: () => isTTY,
    context: () => {
      if (!hasCredentials) {
        throw new Error('Missing credentials');
      }
      return {
        credentials: { clientId: 'client-1', clientSecret: 's3cr3t' },
        stateDir: join(dir, '.state-dir'),
        now: () => new Date('2026-11-29T00:00:00.000Z'),
        http: http.deps,
      };
    },
    openRepository: () => openBrokerageRepository(database),
    brokerageOutputTimeZone: () => loadBrokerageOutputTimeZone(dir),
  });
  for (const each of [command, ...command.commands]) {
    each.exitOverride().configureOutput({ writeErr: () => undefined });
  }
  await command.parseAsync(args, { from: 'user' });
  return {
    out: log.mock.calls.map((call) => String(call[0])),
    err: warn.mock.calls.map((call) => String(call[0])),
  };
}

interface Shown {
  key: string;
  name: string;
  deposit: number;
  currency: string;
  'created-at': string;
  'updated-at': string;
  items: {
    symbol: string;
    quantity: number;
    currency: string;
    'average-cost': number;
  }[];
}

async function show(key: string): Promise<Shown> {
  return JSON.parse((await run(['show', key])).out.join('\n')) as Shown;
}

async function content(key: string) {
  const { name, items } = await show(key);
  return { name, items: items.map((item) => item.symbol) };
}

describe('brokerage store and destroy', () => {
  it('creates an empty brokerage and deletes it', async () => {
    const stored = await run(['store', 'tech', '--name', 'Tech stocks']);

    expect(stored.out).toEqual(['Created brokerage tech (Tech stocks)']);
    expect(await content('tech')).toEqual({ name: 'Tech stocks', items: [] });

    const destroyed = await run(['destroy', 'tech', '--yes']);

    expect(destroyed.out).toEqual(['Deleted brokerage tech']);
    await expect(run(['show', 'tech'])).rejects.toThrow('Brokerage tech does not exist');
  });

  it('creates a brokerage with --items after checking every code', async () => {
    const stored = await run(['store', 'tech', '--name', 'Tech', '--items', 'aapl, 005930,AAPL']);

    expect(stockLookups).toEqual(['AAPL,005930']);
    expect(stored.out).toEqual(['Created brokerage tech (Tech)', 'Brokerage tech items: [AAPL, 005930]']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL', '005930'] });
  });

  it('needs no credentials when there are no codes to check', async () => {
    hasCredentials = false;

    await run(['store', 'tech', '--name', 'Tech']);
    await run(['update', 'tech', '--items', '']);

    expect(await content('tech')).toEqual({ name: 'Tech', items: [] });
    await expect(run(['store', 'other', '--items', 'AAPL'])).rejects.toThrow('Missing credentials');
  });

  it('store --items fails and creates nothing when a code is not a stock code', async () => {
    await expect(run(['store', 'tech', '--items', '005930,ZZZZ'])).rejects.toThrow(
      'Not stock codes: ZZZZ. Brokerage tech was not created.',
    );
    expect((await run(['list'])).out).toEqual(['[]']);
  });

  it('refuses to overwrite an existing key', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930']);
    stockLookups = [];

    await expect(run(['store', 'tech', '--name', 'Other', '--items', 'AAPL'])).rejects.toThrow(
      'Brokerage tech already exists',
    );
    expect(stockLookups).toEqual([]);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930'] });
  });

  it('updates the name and keeps the items', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930,AAPL']);

    const updated = await run(['update', 'tech', '--name', ' Big tech ']);

    expect(updated.out).toEqual(['Updated brokerage tech name to "Big tech"']);
    expect(await content('tech')).toEqual({ name: 'Big tech', items: ['005930', 'AAPL'] });

    await run(['update', 'tech', '--name', '']);
    expect(await content('tech')).toEqual({ name: '', items: ['005930', 'AAPL'] });
  });

  it('replaces the items with --items, alone or with --name', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930,AAPL']);

    const updated = await run(['update', 'tech', '--items', 'TSLA, 000660,TSLA,']);

    expect(updated.out).toEqual(['Updated brokerage tech items to [TSLA, 000660]']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['TSLA', '000660'] });

    await run(['update', 'tech', '--name', 'Mixed', '--items', 'NVDA']);
    expect(await content('tech')).toEqual({ name: 'Mixed', items: ['NVDA'] });

    await run(['update', 'tech', '--items', '']);
    expect(await content('tech')).toEqual({ name: 'Mixed', items: [] });
  });

  it('update --items keeps the fields of codes that stay', async () => {
    await run(['store', 'tech']);
    await run(['attach-item', 'tech', 'AAPL', '--quantity', '3', '--currency', 'usd']);
    await run(['attach-item', 'tech', 'TSLA']);

    await run(['update', 'tech', '--items', 'NVDA,AAPL']);

    expect((await show('tech')).items).toEqual([
      { symbol: 'AAPL', quantity: 3, currency: 'USD', 'average-cost': 0 },
      { symbol: 'NVDA', quantity: 0, currency: 'USD', 'average-cost': 0 },
    ]);
  });

  it('update --items stores lower-case codes in upper case', async () => {
    await run(['store', 'tech', '--name', 'Tech']);

    const updated = await run(['update', 'tech', '--items', 'aapl,AAPL,tsla']);

    expect(stockLookups).toEqual(['AAPL,TSLA']);
    expect(updated.out).toEqual(['Updated brokerage tech items to [AAPL, TSLA]']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL', 'TSLA'] });
  });

  it('update --items fails and changes nothing when a code is not a stock code', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930']);
    stockLookups = [];

    await expect(
      run(['update', 'tech', '--name', 'New', '--items', '삼성전자,005930,ZZZZ']),
    ).rejects.toThrow('Not stock codes: 삼성전자, ZZZZ. Brokerage tech was not changed.');
    expect(stockLookups).toEqual(['005930,ZZZZ']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930'] });
  });

  it('update requires a change and an existing key', async () => {
    await run(['store', 'tech', '--name', 'Tech']);

    await expect(run(['update', 'tech'])).rejects.toThrow(
      'give --name, --items, --deposit, --currency or several.',
    );
    await expect(run(['update', 'nope', '--name', 'X'])).rejects.toThrow(
      'Brokerage nope does not exist',
    );
    expect(await content('tech')).toEqual({ name: 'Tech', items: [] });
  });

  it('starts with a 0 USD deposit, and update sets the deposit and currency alone', async () => {
    await run(['store', 'tech', '--name', 'Tech', '--items', 'AAPL']);
    const before = await show('tech');
    expect([before.deposit, before.currency]).toEqual([0, 'USD']);

    const updated = await run(['update', 'tech', '--deposit', '1500.5', '--currency', 'KRW']);

    expect(updated.out).toEqual([
      'Updated brokerage tech deposit to 1500.5',
      'Updated brokerage tech currency to KRW',
    ]);
    const after = await show('tech');
    expect([after.name, after.deposit, after.currency]).toEqual(['Tech', 1500.5, 'KRW']);
    expect(after.items.map((item) => item.symbol)).toEqual(['AAPL']);
    expect(after['updated-at'] > before['updated-at']).toBe(true);

    await run(['update', 'tech', '--deposit', '0']);
    expect((await show('tech')).deposit).toBe(0);
    await expect(run(['update', 'tech', '--currency', 'EUR'])).rejects.toThrow();
    await expect(run(['update', 'tech', '--deposit', '-1'])).rejects.toThrow();
  });

  it('stores an empty name when --name is omitted', async () => {
    const stored = await run(['store', 'tech']);

    expect(stored.out).toEqual(['Created brokerage tech']);
    expect(await content('tech')).toEqual({ name: '', items: [] });
  });

  it('rejects a name longer than 255 characters', async () => {
    await expect(run(['store', 'tech', '--name', 'x'.repeat(256)])).rejects.toThrow(CommanderError);
  });

  it('refuses to destroy without --yes and keeps the account', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', 'AAPL']);

    await expect(run(['destroy', 'tech'])).rejects.toThrow(
      'Deleting brokerage tech cannot be undone. Run again with --yes to delete it.',
    );
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL'] });
  });

  it('destroys a brokerage with its items, so the key can be reused empty', async () => {
    await run(['store', 'tech', '--name', 'Tech', '--items', 'AAPL']);

    await run(['destroy', 'tech', '--yes']);
    await run(['store', 'tech']);

    expect(await content('tech')).toEqual({ name: '', items: [] });
  });

  it('reports a missing key before asking for --yes', async () => {
    await expect(run(['destroy', 'nope'])).rejects.toThrow('Brokerage nope does not exist');
  });

  it('fails to destroy a missing key', async () => {
    await expect(run(['destroy', 'nope', '--yes'])).rejects.toThrow('Brokerage nope does not exist');
  });
});

describe('brokerage key validation', () => {
  it('rejects keys that are not 1 to 64 letters, digits, _ or -', async () => {
    for (const key of ['../x', 'a/b', 'a.b', '', 'with space', 'k'.repeat(65)]) {
      await expect(run(['store', key, '--name', 'X'])).rejects.toThrow(CommanderError);
      await expect(run(['show', key])).rejects.toThrow(CommanderError);
    }
  });

  it('accepts letters, digits, _ and -', async () => {
    await run(['store', 'My_list-2', '--name', 'X']);

    expect(await content('My_list-2')).toEqual({ name: 'X', items: [] });
  });
});

describe('brokerage attach-item and detach-item', () => {
  beforeEach(async () => {
    await run(['store', 'tech', '--name', 'Tech']);
  });

  it('appends codes in order and removes one', async () => {
    const attached = await run(['attach-item', 'tech', '005930']);
    await run(['attach-item', 'tech', 'AAPL']);
    await run(['attach-item', 'tech', '000660']);

    expect(attached.out).toEqual(['Added 005930 to brokerage tech']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930', 'AAPL', '000660'] });

    const detached = await run(['detach-item', 'tech', 'AAPL']);

    expect(detached.out).toEqual(['Removed AAPL from brokerage tech']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930', '000660'] });
  });

  it('sets the quantity, average cost and currency on every code it adds', async () => {
    await run(['attach-item', 'tech', 'AAPL,TSLA', '--quantity', '1.5', '--average-cost', '180.25', '--currency', 'USD']);
    await run(['attach-item', 'tech', '005930', '--quantity', '10']);

    expect((await show('tech')).items).toEqual([
      { symbol: 'AAPL', quantity: 1.5, currency: 'USD', 'average-cost': 180.25 },
      { symbol: 'TSLA', quantity: 1.5, currency: 'USD', 'average-cost': 180.25 },
      { symbol: '005930', quantity: 10, currency: 'USD', 'average-cost': 0 },
    ]);
  });

  it('rejects a negative or non-numeric amount and an unknown currency', async () => {
    await expect(run(['attach-item', 'tech', 'AAPL', '--quantity', '-1'])).rejects.toThrow(CommanderError);
    await expect(run(['attach-item', 'tech', 'AAPL', '--average-cost', 'abc'])).rejects.toThrow(CommanderError);
    await expect(run(['attach-item', 'tech', 'AAPL', '--currency', 'EUR'])).rejects.toThrow(CommanderError);
    expect(await content('tech')).toEqual({ name: 'Tech', items: [] });
  });

  it('warns and changes nothing when the code is already there', async () => {
    await run(['attach-item', 'tech', '005930', '--quantity', '2']);

    const result = await run(['attach-item', 'tech', '005930', '--quantity', '9']);

    expect(result).toEqual({ out: [], err: ['005930 is already in brokerage tech'] });
    expect((await show('tech')).items).toEqual([
      { symbol: '005930', quantity: 2, currency: 'USD', 'average-cost': 0 },
    ]);
  });

  it('warns and changes nothing when the code is not there', async () => {
    await run(['attach-item', 'tech', '005930']);

    const result = await run(['detach-item', 'tech', 'AAPL']);

    expect(result).toEqual({ out: [], err: ['AAPL is not in brokerage tech'] });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930'] });
  });

  it('trims the code and rejects an empty one', async () => {
    await run(['attach-item', 'tech', ' 005930 ']);

    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930'] });
    await expect(run(['attach-item', 'tech', ' '])).rejects.toThrow(CommanderError);
  });

  it('attaches comma-separated codes in one call, skipping ones already there', async () => {
    await run(['attach-item', 'tech', 'AAPL']);

    const result = await run(['attach-item', 'tech', '005930, AAPL,000660,005930,']);

    expect(result).toEqual({
      out: ['Added 005930 to brokerage tech', 'Added 000660 to brokerage tech'],
      err: ['AAPL is already in brokerage tech'],
    });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL', '005930', '000660'] });
  });

  it('looks all codes up in one request and skips the ones that are not stock codes', async () => {
    const result = await run(['attach-item', 'tech', '005930,삼성전자,ZZZZ,tsla']);

    expect(stockLookups).toEqual(['005930,ZZZZ,TSLA']);
    expect(result).toEqual({
      out: ['Added 005930 to brokerage tech', 'Added TSLA to brokerage tech'],
      err: ['삼성전자 is not a stock code, not added', 'ZZZZ is not a stock code, not added'],
    });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930', 'TSLA'] });
  });

  it('changes nothing when no code is a stock code', async () => {
    const result = await run(['attach-item', 'tech', 'ZZZZ']);
    const hangul = await run(['attach-item', 'tech', '삼성전자']);

    expect(result).toEqual({ out: [], err: ['ZZZZ is not a stock code, not added'] });
    expect(hangul).toEqual({ out: [], err: ['삼성전자 is not a stock code, not added'] });
    expect(stockLookups).toEqual(['ZZZZ']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: [] });
  });

  it('adds API-unknown codes with --force and without credentials', async () => {
    hasCredentials = false;
    const result = await run(['attach-item', 'tech', 'ZZZZ', '--force']);
    expect(result).toEqual({
      out: ['Added ZZZZ to brokerage tech'],
      err: [],
    });
    expect(stockLookups).toEqual([]);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['ZZZZ'] });
  });

  it('treats a code in another case as the stored symbol', async () => {
    await run(['attach-item', 'tech', 'AAPL']);

    const result = await run(['attach-item', 'tech', 'aapl']);

    expect(result).toEqual({ out: [], err: ['AAPL is already in brokerage tech'] });
  });

  it('attaches the same code in two cases once, without a warning', async () => {
    const result = await run(['attach-item', 'tech', 'aapl,AAPL']);

    expect(result).toEqual({ out: ['Added AAPL to brokerage tech'], err: [] });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL'] });
  });

  it('detaches a code given in lower case', async () => {
    await run(['attach-item', 'tech', 'aapl']);

    const result = await run(['detach-item', 'tech', 'aapl']);

    expect(result).toEqual({ out: ['Removed AAPL from brokerage tech'], err: [] });
    expect(await content('tech')).toEqual({ name: 'Tech', items: [] });
  });

  it('detaches comma-separated codes in one call, warning about ones not there', async () => {
    await run(['attach-item', 'tech', '005930,AAPL,000660']);

    const result = await run(['detach-item', 'tech', 'aapl, ZZZZ,005930,AAPL,']);

    expect(result).toEqual({
      out: ['Removed AAPL from brokerage tech', 'Removed 005930 from brokerage tech'],
      err: ['ZZZZ is not in brokerage tech'],
    });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['000660'] });
  });

  it('rejects a code list with no codes', async () => {
    await expect(run(['attach-item', 'tech', ' , '])).rejects.toThrow(CommanderError);
    await expect(run(['detach-item', 'tech', ' , '])).rejects.toThrow(CommanderError);
  });

  it('fails for a missing key', async () => {
    await expect(run(['attach-item', 'nope', '005930'])).rejects.toThrow(
      'Brokerage nope does not exist',
    );
    expect(stockLookups).toEqual([]);
    await expect(run(['detach-item', 'nope', '005930'])).rejects.toThrow(
      'Brokerage nope does not exist',
    );
  });
});

describe('brokerage update-item', () => {
  beforeEach(async () => {
    await run(['store', 'tech', '--name', 'Tech', '--items', 'AAPL,TSLA,005930']);
    stockLookups = [];
  });

  it('sets only the given fields on every code given, without calling the API', async () => {
    await run(['update-item', 'tech', 'AAPL', '--quantity', '2', '--currency', 'USD']);

    const result = await run(['update-item', 'tech', 'aapl,TSLA', '--average-cost', '150']);

    expect(result.out).toEqual(['Updated AAPL in brokerage tech', 'Updated TSLA in brokerage tech']);
    expect(stockLookups).toEqual([]);
    expect((await show('tech')).items).toEqual([
      { symbol: 'AAPL', quantity: 2, currency: 'USD', 'average-cost': 150 },
      { symbol: 'TSLA', quantity: 0, currency: 'USD', 'average-cost': 150 },
      { symbol: '005930', quantity: 0, currency: 'USD', 'average-cost': 0 },
    ]);
  });

  it('needs at least one field', async () => {
    await expect(run(['update-item', 'tech', 'AAPL'])).rejects.toThrow(
      'give --quantity, --average-cost, --currency or several.',
    );
  });

  it('fails and changes nothing when a code is not in the account', async () => {
    await expect(run(['update-item', 'tech', 'AAPL,NVDA', '--quantity', '1'])).rejects.toThrow(
      'Not in brokerage tech: NVDA. Brokerage tech was not changed.',
    );
    expect((await show('tech')).items[0]).toEqual({
      symbol: 'AAPL',
      quantity: 0,
      currency: 'USD',
      'average-cost': 0,
    });
  });

  it('fails for a missing key', async () => {
    await expect(run(['update-item', 'nope', 'AAPL', '--quantity', '1'])).rejects.toThrow(
      'Brokerage nope does not exist',
    );
  });
});

describe('brokerage show', () => {
  it('prints the brokerage and its items as JSON without a TTY', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930', '--quantity', '10', '--average-cost', '71000', '--currency', 'KRW']);
    await run(['attach-item', 'tech', 'AAPL']);

    const shown = await show('tech');

    expect(shown['created-at']).toMatch(/Z$/);
    expect(shown['updated-at']).toMatch(/Z$/);
    expect(shown).toEqual({
      key: 'tech',
      name: 'Tech',
      deposit: 0,
      currency: 'USD',
      'created-at': shown['created-at'],
      'updated-at': shown['updated-at'],
      items: [
        { symbol: '005930', quantity: 10, currency: 'KRW', 'average-cost': 71000 },
        { symbol: 'AAPL', quantity: 0, currency: 'USD', 'average-cost': 0 },
      ],
    });
  });

  it('prints created-at and updated-at in TOSS_INVEST_TIMEZONE when set', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    const utc = await show('tech');
    writeFileSync(join(dir, '.env'), "TOSS_INVEST_TIMEZONE='America/New_York'\n");

    const localized = await show('tech');
    const instant = Date.parse(utc['created-at']);
    expect(localized['created-at']).toBe(formatIso(instant, 'America/New_York'));
    expect(localized['updated-at']).toBe(formatIso(Date.parse(utc['updated-at']), 'America/New_York'));
  });

  it('prints the name and an item table on a TTY, and items alone as CSV', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', 'AAPL', '--quantity', '1.5', '--currency', 'USD']);

    expect((await run(['show', 'tech'], true)).out).toEqual([
      'Name: Tech',
      'Deposit: 0 USD',
      'symbol  quantity  currency  average-cost\n' +
        '------  --------  --------  ------------\n' +
        'AAPL    1.5       USD       0',
    ]);
    expect((await run(['show', 'tech', '--format', 'csv'])).out).toEqual([
      'symbol,quantity,currency,average-cost\nAAPL,1.5,USD,0',
    ]);
    expect((await run(['show', 'tech', '--json-path', '$.items[0].symbol'])).out).toEqual(['"AAPL"']);
  });

  it('says when there are no items', async () => {
    await run(['store', 'tech', '--name', 'Tech']);

    expect((await run(['show', 'tech'], true)).out).toEqual(['Name: Tech', 'Deposit: 0 USD', '(no rows)']);
    expect((await show('tech')).items).toEqual([]);
  });

  it('fails for a missing key', async () => {
    await expect(run(['show', 'nope'])).rejects.toThrow('Brokerage nope does not exist');
  });
});

describe('brokerage list', () => {
  it('prints an empty JSON array when there are no accounts', async () => {
    expect((await run(['list'])).out).toEqual(['[]']);
  });

  it('prints key, name and item-counts sorted by key, as JSON without a TTY', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['store', 'bank', '--name', 'Banks']);
    await run(['attach-item', 'tech', '005930']);
    await run(['attach-item', 'tech', 'AAPL']);

    const result = await run(['list']);

    expect(JSON.parse(result.out.join('\n'))).toEqual([
      { key: 'bank', name: 'Banks', 'item-counts': 0 },
      { key: 'tech', name: 'Tech', 'item-counts': 2 },
    ]);
  });

  it('prints a table on a TTY', async () => {
    expect((await run(['list'], true)).out).toEqual(['(no rows)']);

    await run(['store', 'tech', '--name', 'Tech']);

    expect((await run(['list'], true)).out).toEqual([
      'key   name  item-counts\n----  ----  -----------\ntech  Tech  0',
    ]);
  });
});

describe('brokerage without tables', () => {
  const MISSING = 'The database tables do not exist. Run `toss-invest-cli config database generate` first.';

  it('points to config database generate', async () => {
    database = { kind: 'sqlite', path: join(dir, 'empty.sqlite') };
    createSqliteFile(database);

    for (const args of [['list'], ['show', 'tech'], ['store', 'tech']]) {
      await expect(run(args)).rejects.toThrow(MISSING);
    }
  });

  it('creates neither the SQLite file nor its folder', async () => {
    database = { kind: 'sqlite', path: join(dir, 'nowhere', 'accounts.sqlite') };

    for (const args of [['list'], ['show', 'tech'], ['store', 'tech']]) {
      await expect(run(args)).rejects.toThrow(MISSING);
    }
    expect(existsSync(join(dir, 'nowhere'))).toBe(false);
  });
});
