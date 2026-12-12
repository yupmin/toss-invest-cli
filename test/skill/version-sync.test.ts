import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import pkg from '../../package.json' with { type: 'json' };
import { parseSkillMetadata } from '../../src/skill/metadata.js';

describe('skill version sync', () => {
  it('matches package.json in SKILL.md metadata', async () => {
    const markdown = await readFile(
      join(import.meta.dirname, '../../skills/toss-invest-cli/SKILL.md'),
      'utf8',
    );
    const meta = parseSkillMetadata(markdown);
    expect(meta.cliVersion).toBe(pkg.version);
    expect(meta.minCliVersion).toBe(pkg.version);
  });
});