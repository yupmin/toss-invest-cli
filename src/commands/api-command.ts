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
  const response = await callApi<ApiResponse | undefined>(request, deps.context());
  if (response === undefined) {
    console.error('Done.');
    return;
  }
  console.log(
    formatResult(localizeDateTimes(response.result, deps.outputTimeZone()), options, deps.isTTY()),
  );
}

export function printGet(
  path: string,
  query: NonNullable<ApiRequest['query']>,
  options: OutputOptions,
  deps: ApiCommandDeps,
): Promise<void> {
  return printApiResult({ method: 'GET', path, query }, options, deps);
}
