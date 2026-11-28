import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fetchLiveSpec, LOCAL_SPEC_FILE, readLocalSpec } from '../src/spec.js';

function currentVersion(): string {
  try {
    return readLocalSpec(LOCAL_SPEC_FILE).info.version;
  } catch {
    return '(none)';
  }
}

const spec = await fetchLiveSpec();
const previous = currentVersion();
mkdirSync(dirname(LOCAL_SPEC_FILE), { recursive: true });
writeFileSync(LOCAL_SPEC_FILE, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`${LOCAL_SPEC_FILE}: info.version ${previous} -> ${spec.info.version}`);
