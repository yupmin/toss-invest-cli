import { callApi, createApiContext, type ApiContext } from '../auth/client.js';
import type { ApiRequest } from '../http/send.js';
import { loadTimeZone } from '../config/env.js';
import { formatResult, type OutputOptions } from '../output/format.js';
import { localizeDateTimes } from '../time/timezone.js';

export interface ApiCommandDeps {
  context: () => ApiContext;
  isTTY: () => boolean;
  outputTimeZone: () => string;
}

export const defaultApiCommandDeps: ApiCommandDeps = {
  context: () => createApiContext(process.cwd()),
  isTTY: () => process.stdout.isTTY,
  outputTimeZone: () => loadTimeZone(process.cwd()),
};

interface ApiResponse {
  result: unknown;
}

export async function printApiResult(
  request: ApiRequest,
  options: OutputOptions,
  deps: ApiCommandDeps,
): Promise<void> {
  const { result } = await callApi<ApiResponse>(request, deps.context());
  console.log(formatResult(localizeDateTimes(result, deps.outputTimeZone()), options, deps.isTTY()));
}
