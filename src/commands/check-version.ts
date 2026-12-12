import { Command } from 'commander';
import { loadApiBaseUrl } from '../config/api-base-url.js';
import type { SendDeps } from '../http/send.js';
import { fetchLiveSpec, LOCAL_SPEC_FILE, readLocalSpec } from '../spec.js';

export interface CheckVersionDeps {
  specFile: string;
  cwd: () => string;
  http?: Partial<SendDeps>;
}

export function createCheckVersionCommand(
  deps: CheckVersionDeps = { specFile: LOCAL_SPEC_FILE, cwd: () => process.cwd() },
): Command {
  return new Command('check-version')
    .description('Compare spec/openapi.json with the live API version')
    .action(async () => {
      const local = readLocalSpec(deps.specFile).info.version;
      const http = { ...deps.http, baseUrl: loadApiBaseUrl(deps.cwd()) };
      const live = (await fetchLiveSpec(http)).info.version;
      if (local === live) {
        console.log(`Spec is up to date (version ${local})`);
        return;
      }
      console.log(`Spec version differs: local ${local}, live ${live}`);
      console.log('Run `npm run spec:update` to refresh spec/openapi.json.');
      process.exitCode = 1;
    });
}
