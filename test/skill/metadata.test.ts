import { describe, expect, it } from 'vitest';
import { parseSkillMetadata } from '../../src/skill/metadata.js';

const SAMPLE = `---
name: toss-invest-cli
metadata:
  cli-version: "1.2.3"
  min-cli-version: "1.0.0"
---

# Title
`;

describe('parseSkillMetadata', () => {
  it('reads nested metadata versions', () => {
    expect(parseSkillMetadata(SAMPLE)).toEqual({
      cliVersion: '1.2.3',
      minCliVersion: '1.0.0',
    });
  });
});