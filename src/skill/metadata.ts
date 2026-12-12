import { readFile } from 'node:fs/promises';

export interface SkillMetadata {
  cliVersion?: string;
  minCliVersion?: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

function parseYamlScalar(block: string, key: string): string | undefined {
  const metadataBlock = /metadata:\s*\n([\s\S]*?)(?=\n[A-Za-z_-]+:|\n*$)/.exec(block);
  const searchIn = metadataBlock !== null ? (metadataBlock[1] ?? '') : block;
  const line = searchIn
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith(`${key}:`));
  if (line === undefined) {
    return undefined;
  }
  return line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '');
}

export function parseSkillMetadata(markdown: string): SkillMetadata {
  const match = FRONTMATTER.exec(markdown);
  if (match === null) {
    return {};
  }
  const block = match[1] ?? '';
  const meta: SkillMetadata = {};
  const cliVersion = parseYamlScalar(block, 'cli-version');
  const minCliVersion = parseYamlScalar(block, 'min-cli-version');
  if (cliVersion !== undefined) {
    meta.cliVersion = cliVersion;
  }
  if (minCliVersion !== undefined) {
    meta.minCliVersion = minCliVersion;
  }
  return meta;
}

export async function readSkillMetadataFromDir(skillDir: string): Promise<SkillMetadata> {
  const markdown = await readFile(`${skillDir}/SKILL.md`, 'utf8');
  return parseSkillMetadata(markdown);
}