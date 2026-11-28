import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SPEC_URL = 'https://openapi.tossinvest.com/openapi-docs/latest/openapi.json';
const SPEC_PATH = join(import.meta.dirname, '..', 'spec', 'openapi.json');

interface SpecHeader {
  openapi: string;
  info: { version: string };
}

function isSpec(value: unknown): value is SpecHeader {
  if (typeof value !== 'object' || value === null) return false;
  const { openapi, info } = value as Record<string, unknown>;
  return (
    typeof openapi === 'string' &&
    typeof info === 'object' &&
    info !== null &&
    typeof (info as Record<string, unknown>).version === 'string'
  );
}

function currentVersion(): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(SPEC_PATH, 'utf8'));
    return isSpec(parsed) ? parsed.info.version : '(invalid)';
  } catch {
    return '(none)';
  }
}

const response = await fetch(SPEC_URL);
if (!response.ok) {
  throw new Error(`GET ${SPEC_URL} failed with HTTP ${String(response.status)}`);
}
const spec: unknown = JSON.parse(await response.text());
if (!isSpec(spec)) {
  throw new Error(`${SPEC_URL} is not an OpenAPI document`);
}

const previous = currentVersion();
mkdirSync(dirname(SPEC_PATH), { recursive: true });
writeFileSync(SPEC_PATH, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`${SPEC_PATH}: info.version ${previous} -> ${spec.info.version}`);
