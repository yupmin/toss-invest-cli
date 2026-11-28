import { describe, expect, it } from 'vitest';
import { defaultFormat, formatResult, render } from '../../src/output/format.js';

const accounts = [
  { accountNo: '12345678901', accountSeq: 1, accountType: 'BROKERAGE' },
  { accountNo: '999', accountSeq: 22, accountType: 'PENSION_SAVINGS' },
];

describe('defaultFormat', () => {
  it('is table on a TTY and json otherwise', () => {
    expect(defaultFormat(true)).toBe('table');
    expect(defaultFormat(false)).toBe('json');
  });
});

describe('render', () => {
  it('renders an array as an aligned table', () => {
    expect(render(accounts, 'table')).toBe(
      [
        'accountNo    accountSeq  accountType',
        '-----------  ----------  ---------------',
        '12345678901  1           BROKERAGE',
        '999          22          PENSION_SAVINGS',
      ].join('\n'),
    );
  });

  it('renders the full value as JSON', () => {
    const result = { total: { krw: '1' }, items: [{ a: 1 }] };
    expect(JSON.parse(render(result, 'json'))).toEqual(result);
  });

  it('renders CSV with a header and quotes fields that need it', () => {
    const rows = [{ name: 'a,b', note: 'say "hi"', n: 1 }];
    expect(render(rows, 'csv')).toBe('name,note,n\n"a,b","say ""hi""",1');
  });

  it('shows nested objects and arrays as [object] in table and csv', () => {
    const result = { rate: '0.1', amount: { krw: '1' }, items: [1, 2], none: null };
    expect(render(result, 'csv')).toBe('rate,amount,items,none\n0.1,[object],[object],');
    expect(render(result, 'table').split('\n')[2]).toBe('0.1   [object]  [object]');
  });

  it('pads Hangul by its two-column width', () => {
    const table = render([{ name: '삼성전자', symbol: '005930' }, { name: 'AAPL', symbol: 'AAPL' }], 'table');
    expect(table.split('\n')).toEqual([
      'name      symbol',
      '--------  ------',
      '삼성전자  005930',
      'AAPL      AAPL',
    ]);
  });

  it('handles an empty array', () => {
    expect(render([], 'table')).toBe('(no rows)');
    expect(render([], 'csv')).toBe('');
    expect(render([], 'json')).toBe('[]');
  });
});

describe('formatResult', () => {
  const overview = {
    total: { krw: '1' },
    items: [
      { symbol: '005930', name: '삼성전자', quantity: '100', profitLoss: { rate: '0.1' } },
      { symbol: 'AAPL', name: 'Apple Inc.', quantity: '10', profitLoss: { rate: '0.2' } },
    ],
  };

  it('shows the node at --json-path', () => {
    expect(formatResult(overview, { format: 'csv', jsonPath: '$.items' }, true)).toBe(
      'symbol,name,quantity,profitLoss\n005930,삼성전자,100,[object]\nAAPL,Apple Inc.,10,[object]',
    );
    expect(formatResult(overview, { jsonPath: '$.items[1].profitLoss' }, false)).toBe(
      JSON.stringify({ rate: '0.2' }, null, 2),
    );
    expect(formatResult(overview, { format: 'json', jsonPath: '$' }, true)).toBe(
      JSON.stringify(overview, null, 2),
    );
  });

  it('rejects a path that is missing or malformed', () => {
    expect(() => formatResult(overview, { jsonPath: '$.nope' }, true)).toThrow('not found');
    expect(() => formatResult(overview, { jsonPath: '$.items[9]' }, true)).toThrow('not found');
    expect(() => formatResult(overview, { jsonPath: 'items' }, true)).toThrow('start with $');
    expect(() => formatResult(overview, { jsonPath: '$items' }, true)).toThrow('Unsupported');
  });

  it('keeps only --columns, in the given order, in every format', () => {
    const options = { jsonPath: '$.items', columns: ['quantity', 'symbol'] };
    expect(formatResult(overview, { ...options, format: 'csv' }, true)).toBe(
      'quantity,symbol\n100,005930\n10,AAPL',
    );
    expect(formatResult(overview, options, true).split('\n')[0]).toBe('quantity  symbol');
    expect(JSON.parse(formatResult(overview, options, false))).toEqual([
      { quantity: '100', symbol: '005930' },
      { quantity: '10', symbol: 'AAPL' },
    ]);
  });
});
