import { callApi, type ApiContext } from '../auth/client.js';

/** Upper-case letters, digits, `.` and `-` (e.g. 005930, AAPL, BRK.B). */
export const STOCK_SYMBOL = /^[A-Z0-9.-]+$/;

const SYMBOLS_PER_REQUEST = 200;

export async function lookUpSymbols(symbols: string[], ctx: ApiContext): Promise<Set<string>> {
  const found = new Set<string>();
  if (symbols.length === 0) {
    return found;
  }
  for (let start = 0; start < symbols.length; start += SYMBOLS_PER_REQUEST) {
    const batch = symbols.slice(start, start + SYMBOLS_PER_REQUEST).join(',');
    const response = await callApi<{ result: { symbol: string }[] }>(
      { method: 'GET', path: '/api/v1/stocks', query: { symbols: batch } },
      ctx,
    );
    for (const { symbol } of response.result) {
      found.add(symbol.toUpperCase());
    }
  }
  return found;
}

export interface SymbolValidationOptions {
  /** When set, skip the stocks API and treat every formatted code as known. */
  force?: boolean;
}

/**
 * Codes that must be rejected or skipped, in list order.
 * With `--force`, only codes that do not match {@link STOCK_SYMBOL} count as unknown.
 */
export async function unknownSymbols(
  symbols: string[],
  context: () => ApiContext,
  options: SymbolValidationOptions = {},
): Promise<string[]> {
  if (symbols.length === 0) {
    return [];
  }
  if (options.force === true) {
    return symbols.filter((symbol) => !STOCK_SYMBOL.test(symbol));
  }
  const found = await lookUpSymbols(
    symbols.filter((symbol) => STOCK_SYMBOL.test(symbol)),
    context(),
  );
  return symbols.filter((symbol) => !found.has(symbol));
}

/** Shared help for `--force` on commands that would otherwise call the stocks API. */
export const FORCE_OPTION_HELP =
  'skip the stocks API lookup; accept codes that match the symbol format (upper-case letters, digits, . and -)';