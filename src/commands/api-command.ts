import { callApi, createApiContext, type ApiContext } from '../auth/client.js';
import type { ApiRequest } from '../http/send.js';
import { loadTimeZone } from '../config/env.js';
import { formatResult, type OutputOptions } from '../output/format.js';
import { localizeDateTimes } from '../time/timezone.js';

export interface ApiCommandDeps {
  context: () => ApiContext;
  isTTY: () => boolean;
  /** Zone for dates the user types and date-times the CLI prints. */
  timeZone: () => string;
}

export const defaultApiCommandDeps: ApiCommandDeps = {
  context: () => createApiContext(process.cwd()),
  isTTY: () => process.stdout.isTTY,
  timeZone: () => loadTimeZone(process.cwd()),
};

/** Every success response wraps its payload as `{ result }`. */
interface ApiResponse {
  result: unknown;
}

/** Calls the API and prints `$.result`, date-times in the user's zone, per the output options (ADR 0004). */
export async function printApiResult(
  request: ApiRequest,
  options: OutputOptions,
  deps: ApiCommandDeps,
): Promise<void> {
  const { result } = await callApi<ApiResponse>(request, deps.context());
  console.log(formatResult(localizeDateTimes(result, deps.timeZone()), options, deps.isTTY()));
}
