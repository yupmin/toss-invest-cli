import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../skills/toss-invest-cli/scripts/render-chart.mjs', import.meta.url));

interface Row {
  timestamp: string;
  close: number;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
}

interface Summary {
  files: { png: string | null; svg: string; html: string };
  rasterizer: string | null;
  interval: string;
  currency: string | null;
  utcOffset: string;
  range: { from: string; to: string };
  counts: { input: number; displayed: number };
  missingMa: number[];
  partialMa: number[];
  first: Row;
  latest: Row;
  nextBefore: string | null;
  warnings: string[];
}

// Candles newest first, like the API: closes 1, 2, ..., n from oldest to newest.
function candles(n: number, { stepMinutes = 1, start = Date.UTC(2026, 11, 2, 14, 0) } = {}) {
  const list = [];
  for (let i = 0; i < n; i++) {
    const t = new Date(start + i * stepMinutes * 60_000 + 9 * 3600_000).toISOString().slice(0, 19);
    const close = i + 1;
    list.push({
      timestamp: `${t}+09:00`,
      openPrice: String(close - 0.5),
      highPrice: String(close + 1),
      lowPrice: String(close - 1),
      closePrice: String(close),
      volume: String(1000 * (i + 1)),
      currency: 'USD',
    });
  }
  return list.reverse();
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'render-chart-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function render(input: unknown, args: string[] = []): Summary {
  const out = execFileSync(process.execPath, [SCRIPT, '--out', join(dir, 'chart'), ...args], {
    input: JSON.stringify(input),
    encoding: 'utf8',
  });
  return JSON.parse(out) as Summary;
}

describe('render-chart.mjs', () => {
  it('sorts candles, displays the latest 30 and computes the averages', () => {
    const summary = render({ candles: candles(89), nextBefore: '2026-12-02T22:00:00+09:00' }, ['--symbol', 'ANT']);

    expect(summary.counts).toEqual({ input: 89, displayed: 30 });
    expect(summary.interval).toBe('1m');
    expect(summary.currency).toBe('USD');
    expect(summary.utcOffset).toBe('+09:00');
    expect(summary.files.png).toBeNull();
    expect(summary.rasterizer).toBeNull();
    // Displayed closes are 60..89; the average of the last N closes ending at c is c - (N - 1) / 2.
    expect(summary.first).toMatchObject({ close: 60, ma5: 58, ma20: 50.5, ma60: 30.5 });
    expect(summary.latest).toMatchObject({ close: 89, ma5: 87, ma20: 79.5, ma60: 59.5 });
    expect(summary.missingMa).toEqual([]);
    expect(summary.partialMa).toEqual([]);
    expect(summary.nextBefore).toBe('2026-12-02T22:00:00+09:00');
    expect(summary.warnings).toEqual([]);

    const svg = readFileSync(summary.files.svg, 'utf8');
    expect(svg).toContain('ANT · 1분봉');
    expect(svg).toContain('5봉');
    expect(svg).toContain('#e03131');
    expect(svg).not.toContain('5분');
    const html = readFileSync(summary.files.html, 'utf8');
    expect(html).toContain('<html lang="ko">');
    expect(html).toContain('<svg');
    expect(html).toContain('id="crosshair"');
    expect(html.match(/data-i="/g)).toHaveLength(30);
    const tipsJson = /<script type="application\/json" id="chart-tips">([^]*?)<\/script>/.exec(html)?.[1] ?? '[]';
    const tips = JSON.parse(tipsJson) as { when: string; items: { label: string; value: string }[] }[];
    expect(tips).toHaveLength(30);
    expect(tips.at(-1)?.items.map((item) => item.label)).toContain('전봉 대비');
    expect(tips.at(-1)?.items.find((item) => item.label === '종가')?.value).toBe('89.0');
    expect(svg).toContain('<title>');
  });

  it('omits averages without enough history and warns', () => {
    const summary = render(candles(40));

    expect(summary.counts.displayed).toBe(30);
    expect(summary.missingMa).toEqual([60]);
    expect(summary.partialMa).toEqual([20]);
    expect(summary.latest.ma60).toBeNull();
    expect(summary.warnings.join('\n')).toContain('--before');
    expect(readFileSync(summary.files.svg, 'utf8')).toContain('60봉 (없음)');
  });

  it('merges pages and drops duplicate timestamps', () => {
    const all = candles(89);
    const newer = { candles: all.slice(0, 50), nextBefore: all[50]?.timestamp };
    const older = { candles: all.slice(45), nextBefore: null };
    const a = join(dir, 'a.json');
    const b = join(dir, 'b.json');
    execFileSync('sh', ['-c', `cat > "${a}"`], { input: JSON.stringify(newer) });
    execFileSync('sh', ['-c', `cat > "${b}"`], { input: JSON.stringify(older) });
    const out = execFileSync(process.execPath, [SCRIPT, a, b, '--out', join(dir, 'merged')], { encoding: 'utf8' });
    const summary = JSON.parse(out) as Summary;

    expect(summary.counts.input).toBe(89);
    expect(summary.latest.ma60).toBe(59.5);
    expect(summary.nextBefore).toBeNull();
  });

  it('infers daily candles and uses English labels', () => {
    const summary = render(candles(10, { stepMinutes: 24 * 60 }), ['--lang', 'en', '--display', '5']);

    expect(summary.interval).toBe('1d');
    expect(summary.counts.displayed).toBe(5);
    expect(summary.missingMa).toEqual([20, 60]);
    expect(summary.partialMa).toEqual([]);
    const svg = readFileSync(summary.files.svg, 'utf8');
    expect(svg).toContain('daily candles');
    expect(svg).toContain('MA20 (n/a)');
  });

  it('escapes text in the SVG', () => {
    const summary = render(candles(5), ['--symbol', '<script>alert("x")</script>']);
    const svg = readFileSync(summary.files.svg, 'utf8');

    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('fails on invalid input', () => {
    const bad = candles(3);
    const result = spawnSync(process.execPath, [SCRIPT, '--out', join(dir, 'bad')], {
      input: JSON.stringify({ candles: [{ ...bad[0], closePrice: 'abc' }] }),
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Error: stdin: candles\[0\]\.closePrice is not a number/);
    expect(result.stdout).toBe('');
  });

  it('rejects mixed currencies', () => {
    const list = candles(3);
    const result = spawnSync(process.execPath, [SCRIPT, '--out', join(dir, 'mixed')], {
      input: JSON.stringify({ candles: list.map((c, i) => (i === 0 ? { ...c, currency: 'KRW' } : c)) }),
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('mix currencies');
  });
});
