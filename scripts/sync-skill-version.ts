import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import pkg from '../package.json' with { type: 'json' };

const skillFile = join(import.meta.dirname, '..', 'skills', 'toss-invest-cli', 'SKILL.md');
const version = pkg.version;

const metadataKeys = ['cli-version', 'min-cli-version'] as const;

function setMetadataVersion(block: string, key: string, value: string): string {
  const lineRe = new RegExp(`^(\\s*${key.replaceAll('-', '\\-')}:\\s*).*$`, 'm');
  if (lineRe.test(block)) {
    return block.replace(lineRe, `$1"${value}"`);
  }
  const metadataLine = /^metadata:\s*$/m.exec(block);
  if (metadataLine !== null) {
    return block.replace(/^metadata:\s*$/m, `metadata:\n  ${key}: "${value}"`);
  }
  return `${block.trimEnd()}\nmetadata:\n  ${key}: "${value}"\n`;
}

async function main(): Promise<void> {
  let markdown = await readFile(skillFile, 'utf8');
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (frontmatter === null) {
    throw new Error('SKILL.md is missing YAML frontmatter');
  }
  let block = frontmatter[1] ?? '';
  for (const key of metadataKeys) {
    block = setMetadataVersion(block, key, version);
  }
  markdown = markdown.replace(frontmatter[0], `---\n${block.trimEnd()}\n---`);
  await writeFile(skillFile, markdown);
}

await main();