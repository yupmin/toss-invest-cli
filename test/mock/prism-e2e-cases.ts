import { expect } from 'vitest';

export const SPEC_ORDER_ID =
  '0d5QIHjmtksbsmM-hBRAgP-ExI8iodGm9fAR5txelPfnMM8XQ_swoJdwL5RpGWMo';
export const SPEC_CONDITIONAL_ORDER_ID = 'gaZIG-dYMWil8AAXyPmlRg';
export const SPEC_SECTOR_ID = '100';

export interface CliRunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface PrismE2eCase {
  args: string[];
  /** Extra CLI invocations in the same workspace before `args`. */
  prepare?: readonly (readonly string[])[];
  /** Fresh cwd without the shared API workspace or credentials in the environment. */
  isolated?: boolean;
  /** When set, the case is not run against Prism (documented in the final report). */
  skip?: string;
  assert: (result: CliRunResult) => void;
}

const json = ['--format', 'json'] as const;

function expectOk(result: CliRunResult): void {
  expect(result.code, result.stderr || result.stdout).toBe(0);
}

function parseJson(result: CliRunResult): unknown {
  expectOk(result);
  return JSON.parse(result.stdout.trim()) as unknown;
}

function expectJsonValue(result: CliRunResult): void {
  const value = parseJson(result);
  expect(value).not.toBeNull();
  expect(typeof value).toBe('object');
}

function expectJsonArray(result: CliRunResult): void {
  expect(Array.isArray(parseJson(result))).toBe(true);
}

function expectNoContent(result: CliRunResult): void {
  expectOk(result);
  expect(result.stdout.trim()).toBe('');
  expect(result.stderr).toContain('Done.');
}

/** Runnable command path → case (every registered path must appear here). */
export const PRISM_E2E_CASES: Record<string, PrismE2eCase> = {
  hello: {
    args: ['hello'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Hello, world!');
    },
  },
  'config show': {
    args: ['config', 'show'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('TOSS_INVEST_CLIENT_ID: mock-client-id');
    },
  },
  'config set': {
    args: ['config', 'set', 'timezone', 'UTC'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('TOSS_INVEST_TIMEZONE=UTC');
    },
  },
  'config unset': {
    prepare: [['config', 'set', 'timezone', 'UTC']],
    args: ['config', 'unset', 'timezone'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Removed TOSS_INVEST_TIMEZONE');
    },
  },
  'config database': {
    args: ['config', 'database', 'sqlite'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('TOSS_INVEST_DATABASE=sqlite');
    },
  },
  'config database generate': {
    args: ['config', 'database', 'generate'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Database:');
    },
  },
  'config init': {
    isolated: true,
    args: [
      'config',
      'init',
      '--client-id',
      'prism-init-id',
      '--client-secret',
      'prism-init-secret',
      '--timezone',
      'UTC',
    ],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('TOSS_INVEST_TIMEZONE=UTC');
      expect(result.stdout).not.toContain('prism-init-secret');
    },
  },
  'auth issue-token': {
    args: ['auth', 'issue-token', '--force'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Token saved to');
    },
  },
  'auth purge-token': {
    args: ['auth', 'purge-token'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Token deleted:');
    },
  },
  'check-version': {
    args: ['check-version'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toMatch(/^Spec is up to date \(version /);
    },
  },
  account: {
    args: ['account', ...json],
    assert: (result) => {
      expectJsonArray(result);
      expect(parseJson(result)).toEqual([
        { accountNo: '12345678901', accountSeq: 1, accountType: 'BROKERAGE' },
      ]);
    },
  },
  asset: {
    args: ['asset', ...json],
    assert: (result) => {
      const body = parseJson(result) as { items: { symbol: string }[] };
      expect(body.items.some((item) => item.symbol === '005930')).toBe(true);
    },
  },
  transaction: {
    args: ['transaction', ...json],
    assert: expectJsonValue,
  },
  'stock get': {
    args: ['stock', 'get', '--symbols', '005930,AAPL', ...json],
    assert: expectJsonArray,
  },
  'stock warnings': {
    args: ['stock', 'warnings', '005930', ...json],
    assert: expectJsonValue,
  },
  'stock-all': {
    args: ['stock-all', '--market', 'KOSPI', ...json],
    assert: expectJsonArray,
  },
  'stock-trading-trend credit-trades': {
    args: ['stock-trading-trend', 'credit-trades', '005930', ...json],
    assert: expectJsonValue,
  },
  'stock-trading-trend investor-trading': {
    args: ['stock-trading-trend', 'investor-trading', '005930', ...json],
    assert: expectJsonValue,
  },
  'stock-trading-trend program-trades': {
    args: ['stock-trading-trend', 'program-trades', '005930', ...json],
    assert: expectJsonValue,
  },
  'stock-trading-trend securities-lending': {
    args: ['stock-trading-trend', 'securities-lending', '005930', ...json],
    assert: expectJsonValue,
  },
  'stock-trading-trend short-selling': {
    args: ['stock-trading-trend', 'short-selling', '005930', ...json],
    assert: expectJsonValue,
  },
  'market-info exchange-rate': {
    args: ['market-info', 'exchange-rate', '--base', 'USD', '--quote', 'KRW', ...json],
    assert: expectJsonValue,
  },
  'market-info kr-calendar': {
    args: ['market-info', 'kr-calendar', ...json],
    assert: expectJsonValue,
  },
  'market-info us-calendar': {
    args: ['market-info', 'us-calendar', ...json],
    assert: expectJsonValue,
  },
  'market-data orderbook': {
    args: ['market-data', 'orderbook', '-s', '005930', ...json],
    assert: expectJsonValue,
  },
  'market-data price-limit': {
    args: ['market-data', 'price-limit', '-s', '005930', ...json],
    assert: expectJsonValue,
  },
  'market-data prices': {
    args: ['market-data', 'prices', '--symbols', '005930', ...json],
    assert: (result) => {
      const rows = parseJson(result) as { symbol: string; lastPrice: string }[];
      expect(rows[0]).toEqual(expect.objectContaining({ symbol: '005930', lastPrice: '72000' }));
    },
  },
  'market-data trades': {
    args: ['market-data', 'trades', '-s', 'AAPL', ...json],
    assert: expectJsonValue,
  },
  'market-data-chart': {
    args: ['market-data-chart', '-s', '005930', '--interval', '1d', ...json],
    assert: expectJsonValue,
  },
  'ranking stocks': {
    args: [
      'ranking',
      'stocks',
      '--type',
      'TOP_GAINERS',
      '--market-country',
      'KR',
      '--duration',
      '3mo',
      ...json,
    ],
    assert: expectJsonValue,
  },
  'ranking investor-trading': {
    args: ['ranking', 'investor-trading', ...json],
    assert: expectJsonValue,
  },
  'market-indicator investor-trading': {
    args: ['market-indicator', 'investor-trading', 'KOSPI', '--interval', '1d', ...json],
    assert: expectJsonValue,
  },
  'market-indicator prices': {
    args: ['market-indicator', 'prices', '--symbols', 'KOSPI', ...json],
    assert: expectJsonArray,
  },
  'market-indicator-chart': {
    args: ['market-indicator-chart', 'KOSPI', '--interval', '1d', ...json],
    assert: expectJsonValue,
  },
  'sector list': {
    args: ['sector', 'list', ...json],
    assert: (result) => {
      const body = parseJson(result) as { sectors: unknown[] };
      expect(Array.isArray(body.sectors)).toBe(true);
    },
  },
  'sector get': {
    args: ['sector', 'get', SPEC_SECTOR_ID, '--market-country', 'KR', ...json],
    assert: expectJsonValue,
  },
  'sector etfs': {
    args: ['sector', 'etfs', SPEC_SECTOR_ID, '--market-country', 'KR', ...json],
    assert: (result) => {
      const body = parseJson(result) as { etfs: unknown[] };
      expect(Array.isArray(body.etfs)).toBe(true);
    },
  },
  'sector stocks': {
    args: ['sector', 'stocks', SPEC_SECTOR_ID, '--market-country', 'KR', ...json],
    assert: (result) => {
      const body = parseJson(result) as { stocks: unknown[] };
      expect(Array.isArray(body.stocks)).toBe(true);
    },
  },
  'sector-ranking': {
    args: [
      'sector-ranking',
      '--type',
      'TOP_GAINERS',
      '--market-country',
      'KR',
      '--duration',
      '1mo',
      ...json,
    ],
    assert: expectJsonValue,
  },
  'order-info buying-power': {
    args: ['order-info', 'buying-power', '-c', 'KRW', ...json],
    assert: expectJsonValue,
  },
  'order-info sellable-quantity': {
    args: ['order-info', 'sellable-quantity', '-s', 'AAPL', ...json],
    assert: expectJsonValue,
  },
  'order-info commissions': {
    args: ['order-info', 'commissions', ...json],
    assert: expectJsonValue,
  },
  'order-history list': {
    args: ['order-history', 'list', '--status', 'OPEN', ...json],
    assert: expectJsonValue,
  },
  'order-history get': {
    args: ['order-history', 'get', SPEC_ORDER_ID, ...json],
    assert: expectJsonValue,
  },
  'order create': {
    args: [
      'order',
      'create',
      '-s',
      '005930',
      '--side',
      'BUY',
      '--order-type',
      'LIMIT',
      '-q',
      '1',
      '-p',
      '70000',
      '-y',
      ...json,
    ],
    assert: (result) => {
      const body = parseJson(result) as { orderId: string };
      expect(body.orderId).toBeTruthy();
    },
  },
  'order modify': {
    args: [
      'order',
      'modify',
      SPEC_ORDER_ID,
      '--order-type',
      'LIMIT',
      '-q',
      '1',
      '-p',
      '71000',
      '-y',
      ...json,
    ],
    assert: expectJsonValue,
  },
  'order cancel': {
    args: ['order', 'cancel', SPEC_ORDER_ID, '-y', ...json],
    assert: (result) => {
      const body = parseJson(result) as { orderId: string };
      expect(body.orderId).toBeTruthy();
    },
  },
  'conditional-order-history list': {
    args: ['conditional-order-history', 'list', '--status', 'OPEN', ...json],
    assert: expectJsonValue,
  },
  'conditional-order-history get': {
    args: ['conditional-order-history', 'get', SPEC_CONDITIONAL_ORDER_ID, ...json],
    assert: expectJsonValue,
  },
  'conditional-order create': {
    args: [
      'conditional-order',
      'create',
      '-s',
      '005930',
      '--type',
      'SINGLE',
      '-q',
      '1',
      '--order-type',
      'LIMIT',
      '--expire-date',
      '2026-12-31',
      '--first-side',
      'BUY',
      '--first-trigger',
      '70000',
      '--first-price',
      '70000',
      '-y',
      ...json,
    ],
    assert: (result) => {
      const body = parseJson(result) as { conditionalOrderId?: string };
      expect(body.conditionalOrderId ?? body).toBeTruthy();
    },
  },
  'conditional-order modify': {
    args: [
      'conditional-order',
      'modify',
      SPEC_CONDITIONAL_ORDER_ID,
      '--type',
      'SINGLE',
      '-q',
      '1',
      '--order-type',
      'LIMIT',
      '--expire-date',
      '2026-12-31',
      '--first-side',
      'BUY',
      '--first-trigger',
      '70000',
      '--first-price',
      '70000',
      '-y',
      ...json,
    ],
    assert: expectJsonValue,
  },
  'conditional-order cancel': {
    args: ['conditional-order', 'cancel', SPEC_CONDITIONAL_ORDER_ID, '-y'],
    assert: expectNoContent,
  },
  'brokerage list': {
    args: ['brokerage', 'list', ...json],
    assert: expectJsonArray,
  },
  'brokerage show': {
    args: ['brokerage', 'show', 'e2e', ...json],
    assert: (result) => {
      const body = parseJson(result) as { key: string; items: unknown[] };
      expect(body.key).toBe('e2e');
      expect(Array.isArray(body.items)).toBe(true);
    },
  },
  'brokerage store': {
    args: ['brokerage', 'store', 'e2e-broker-other', '--name', 'Other', '--items', 'AAPL'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Created brokerage e2e-broker-other');
    },
  },
  'brokerage update': {
    args: ['brokerage', 'update', 'e2e', '--name', 'E2E portfolio'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Updated brokerage e2e name');
    },
  },
  'brokerage attach-item': {
    prepare: [['brokerage', 'store', 'attach-broker']],
    args: [
      'brokerage',
      'attach-item',
      'attach-broker',
      '005930',
      '--quantity',
      '1',
      '--currency',
      'KRW',
    ],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Added 005930');
    },
  },
  'brokerage update-item': {
    args: ['brokerage', 'update-item', 'e2e', '005930', '--quantity', '2'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Updated 005930');
    },
  },
  'brokerage detach-item': {
    prepare: [
      ['brokerage', 'store', 'detach-broker', '--items', 'AAPL'],
      ['brokerage', 'attach-item', 'detach-broker', '005930'],
    ],
    args: ['brokerage', 'detach-item', 'detach-broker', '005930'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Removed 005930');
    },
  },
  'brokerage destroy': {
    prepare: [['brokerage', 'store', 'e2e-broker-other']],
    args: ['brokerage', 'destroy', 'e2e-broker-other', '--yes'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Deleted brokerage e2e-broker-other');
    },
  },
  'bookmark list': {
    args: ['bookmark', 'list', ...json],
    assert: expectJsonArray,
  },
  'bookmark show': {
    args: ['bookmark', 'show', 'e2e', ...json],
    assert: (result) => {
      const body = parseJson(result) as { key: string; items: unknown[] };
      expect(body.key).toBe('e2e');
      expect(Array.isArray(body.items)).toBe(true);
    },
  },
  'bookmark store': {
    args: ['bookmark', 'store', 'e2e-other', '--name', 'Other'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Created bookmark e2e-other');
    },
  },
  'bookmark update': {
    args: ['bookmark', 'update', 'e2e', '--name', 'E2E portfolio'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Updated bookmark e2e name');
    },
  },
  'bookmark attach-item': {
    prepare: [['bookmark', 'store', 'attach-me']],
    args: ['bookmark', 'attach-item', 'attach-me', '005930'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Added 005930');
    },
  },
  'bookmark detach-item': {
    prepare: [
      ['bookmark', 'store', 'detach-me'],
      ['bookmark', 'attach-item', 'detach-me', '005930,AAPL'],
    ],
    args: ['bookmark', 'detach-item', 'detach-me', '005930'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Removed 005930');
    },
  },
  'bookmark destroy': {
    prepare: [['bookmark', 'store', 'e2e-other']],
    args: ['bookmark', 'destroy', 'e2e-other', '--yes'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Deleted bookmark e2e-other');
    },
  },
  'skill path': {
    isolated: true,
    args: ['skill', 'path'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('skills/toss-invest-cli');
    },
  },
  'skill status': {
    isolated: true,
    args: ['skill', 'status', '--agent', 'claude', '--project', '--format', 'json'],
    assert: (result) => {
      expectOk(result);
      const json = parseJson(result) as { rows: { state: string }[] };
      expect(json.rows[0]?.state).toBe('missing');
    },
  },
  'skill install': {
    isolated: true,
    args: ['skill', 'install', '--agent', 'claude', '--project', '--dry-run'],
    assert: (result) => {
      expectOk(result);
      expect(result.stdout).toContain('Would install');
    },
  },
};