import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { send, type SendDeps } from './http/send.js';

/** Path of the live OpenAPI document on `BASE_URL`. */
export const LIVE_SPEC_PATH = '/openapi-docs/latest/openapi.json';

/** `src/spec.ts` and the bundled `dist/cli.js` both sit one level under the package root. */
export const LOCAL_SPEC_FILE = fileURLToPath(new URL('../spec/openapi.json', import.meta.url));

export interface Spec {
  openapi: string;
  info: { version: string };
}

export function isSpec(value: unknown): value is Spec {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { openapi, info } = value as Record<string, unknown>;
  return (
    typeof openapi === 'string' &&
    typeof info === 'object' &&
    info !== null &&
    typeof (info as Record<string, unknown>).version === 'string'
  );
}

export function readLocalSpec(file: string): Spec {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isSpec(parsed)) {
    throw new Error(`${file} is not an OpenAPI document`);
  }
  return parsed;
}

export async function fetchLiveSpec(http: Partial<SendDeps> = {}): Promise<Spec> {
  const spec = await send<unknown>({ method: 'GET', path: LIVE_SPEC_PATH }, http);
  if (!isSpec(spec)) {
    throw new Error(`${LIVE_SPEC_PATH} is not an OpenAPI document`);
  }
  return spec;
}
