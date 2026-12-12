import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCheckVersionCommand } from '../../src/commands/check-version.js';
import { ENV_KEYS, writeEnv } from '../../src/config/env.js';
import { LOCAL_SPEC_FILE, readLocalSpec } from '../../src/spec.js';
import { fakeHttp, json } from '../support/fake-http.js';

let dir: string;
let specFile: string;

const spec = (version: string) => ({ openapi: '3.1.0', info: { version }, paths: {} });

beforeEach(async () => {
  Reflect.deleteProperty(process.env, ENV_KEYS.apiBaseUrl);
  dir = await mkdtemp(join(tmpdir(), 'toss-spec-'));
  specFile = join(dir, 'openapi.json');
  await writeFile(specFile, JSON.stringify(spec('1.2.31')));
});

afterEach(async () => {
  process.exitCode = undefined;
  Reflect.deleteProperty(process.env, ENV_KEYS.apiBaseUrl);
  await rm(dir, { recursive: true, force: true });
});

async function run(live: Response) {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const http = fakeHttp([live]);
  await createCheckVersionCommand({ specFile, cwd: () => dir, http: http.deps })
    .exitOverride()
    .parseAsync([], { from: 'user' });
  return { out: log.mock.calls.map((call) => String(call[0])), http };
}

describe('check-version', () => {
  it('reports an up-to-date spec and exits 0', async () => {
    const { out, http } = await run(json(200, spec('1.2.31')));

    expect(out).toEqual(['Spec is up to date (version 1.2.31)']);
    expect(process.exitCode).toBeUndefined();
    expect(http.requests[0]?.url.pathname).toBe('/openapi-docs/latest/openapi.json');
  });

  it('reports both versions and exits 1 when they differ', async () => {
    const { out } = await run(json(200, spec('1.3.0')));

    expect(out).toEqual([
      'Spec version differs: local 1.2.31, live 1.3.0',
      'Run `npm run spec:update` to refresh spec/openapi.json.',
    ]);
    expect(process.exitCode).toBe(1);
  });

  it('rejects a live response that is not an OpenAPI document', async () => {
    await expect(run(json(200, { hello: 'world' }))).rejects.toThrow('not an OpenAPI document');
  });

  it('reads the committed spec by default', () => {
    expect(readLocalSpec(LOCAL_SPEC_FILE).info.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('loads the live spec from TOSS_INVEST_API_BASE_URL', async () => {
    writeEnv(dir, { [ENV_KEYS.apiBaseUrl]: 'http://api.example.test' });
    const http = fakeHttp([json(200, spec('1.2.31'))]);
    await createCheckVersionCommand({
      specFile,
      cwd: () => dir,
      http: http.deps,
    })
      .exitOverride()
      .parseAsync([], { from: 'user' });

    expect(http.requests[0]?.url.origin).toBe('http://api.example.test');
  });
});
