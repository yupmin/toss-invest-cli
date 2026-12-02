#!/usr/bin/env node
// Renders `market-data-chart` / `market-indicator-chart` JSON as a candle chart:
// candles, 5/20/60-candle simple moving averages and a volume panel.
// Writes <base>.svg and <base>.html and, only with --png, tries <base>.png,
// then prints a JSON summary on stdout. Never opens a browser window.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE = `Usage: node render-chart.mjs [file.json ...] [options]

Reads one or more market-data-chart JSON responses (files, or stdin when none),
merges them by timestamp and draws the latest candles with moving averages and volume.

Options:
  --symbol <s>      Symbol shown in the title (default: "chart")
  --display <n>     Candles to display (default: 30)
  --lang <ko|en>    Labels and units (default: ko)
  --interval <1m|1d>  Candle interval (default: inferred from timestamps)
  --out <base>      Output path without extension (default: a temp directory)
  --png             Also try to make a PNG (may launch headless Chrome)
  -h, --help        Show this help`;

const MA_PERIODS = [5, 20, 60];
const W = 960;
const H = 630;
const LEFT = 76;
const RIGHT = 24;
const PRICE_TOP = 74;
const PRICE_BOTTOM = 382;
const VOL_TOP = 436;
const VOL_BOTTOM = 526;
const COLORS = {
  up: '#e03131',
  down: '#1c7ed6',
  ma5: '#f59f00',
  ma20: '#7048e8',
  ma60: '#2f9e44',
};

const TEXT = {
  ko: {
    title: { '1m': '1분봉', '1d': '일봉' },
    up: '상승',
    down: '하락',
    ma: (p) => `${p}봉`,
    missing: '없음',
    volume: '거래량',
    generated: '차트 생성',
    forming: '마지막 봉은 아직 형성 중일 수 있음',
    noRefresh: '자동 갱신되지 않는 스냅샷',
    open: '시가',
    high: '고가',
    low: '저가',
    close: '종가',
    openLong: '시가',
    highLong: '고가',
    lowLong: '저가',
    closeLong: '종가',
    change: '전봉 대비',
  },
  en: {
    title: { '1m': '1-minute candles', '1d': 'daily candles' },
    up: 'Up',
    down: 'Down',
    ma: (p) => `MA${p}`,
    missing: 'n/a',
    volume: 'Volume',
    generated: 'Generated',
    forming: 'the latest candle may still be forming',
    noRefresh: 'snapshot, does not refresh',
    open: 'O',
    high: 'H',
    low: 'L',
    close: 'C',
    openLong: 'Open',
    highLong: 'High',
    lowLong: 'Low',
    closeLong: 'Close',
    change: 'Change',
  },
};

class InputError extends Error {}

function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        symbol: { type: 'string' },
        display: { type: 'string' },
        lang: { type: 'string' },
        interval: { type: 'string' },
        out: { type: 'string' },
        png: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new InputError(`${error.message}\n\n${USAGE}`);
  }
  const { values, positionals } = args;
  if (values.help === true) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }

  const lang = values.lang ?? 'ko';
  if (lang !== 'ko' && lang !== 'en') {
    throw new InputError(`--lang must be ko or en, got "${lang}"`);
  }
  const display = Number(values.display ?? '30');
  if (!Number.isInteger(display) || display < 1 || display > 500) {
    throw new InputError('--display must be an integer from 1 to 500');
  }
  if (values.interval !== undefined && values.interval !== '1m' && values.interval !== '1d') {
    throw new InputError('--interval must be 1m or 1d');
  }
  const symbol = values.symbol ?? 'chart';

  const pages = positionals.length > 0
    ? positionals.map((file) => ({ name: file, text: readFileSync(file, 'utf8') }))
    : [{ name: 'stdin', text: readFileSync(0, 'utf8') }];
  const { candles, nextBefore } = mergePages(pages);
  if (candles.length === 0) {
    throw new InputError('no candles in the input');
  }

  const interval = values.interval ?? inferInterval(candles);
  const chart = buildChart(candles, { display, interval, symbol, lang });

  const base = outputBase(values.out, symbol, interval, chart.rows.at(-1));
  mkdirSync(dirname(base), { recursive: true });
  const svgPath = `${base}.svg`;
  const htmlPath = `${base}.html`;
  const pngPath = `${base}.png`;
  writeFileSync(svgPath, renderSvg(chart, { interactive: false }));
  writeFileSync(htmlPath, renderHtml(chart));

  let rasterizer = null;
  if (values.png === true) {
    rasterizer = rasterize(svgPath, pngPath);
    if (rasterizer === null) {
      chart.warnings.push('No PNG: no rasterizer worked (Chrome, rsvg-convert, ImageMagick, qlmanage). Use the HTML instead.');
    }
  }

  const summary = {
    files: { png: rasterizer === null ? null : pngPath, svg: svgPath, html: htmlPath },
    rasterizer,
    symbol,
    interval,
    currency: chart.currency,
    utcOffset: chart.utcOffset,
    range: { from: chart.rows[0].timestamp, to: chart.rows.at(-1).timestamp },
    counts: { input: candles.length, displayed: chart.rows.length },
    maPeriods: MA_PERIODS,
    missingMa: chart.missingMa,
    partialMa: chart.partialMa,
    first: summarizeRow(chart.rows[0]),
    latest: summarizeRow(chart.rows.at(-1)),
    nextBefore,
    generatedAt: chart.generatedAt,
    warnings: chart.warnings,
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

// ---------- input ----------

function mergePages(pages) {
  const byTime = new Map();
  let oldest = null;
  for (const page of pages) {
    let data;
    try {
      data = JSON.parse(page.text);
    } catch (error) {
      throw new InputError(`${page.name}: not JSON (${error.message})`);
    }
    const list = Array.isArray(data) ? data : data?.candles;
    if (!Array.isArray(list)) {
      throw new InputError(`${page.name}: expected an object with "candles" or an array of candles`);
    }
    list.forEach((raw, index) => {
      const candle = parseCandle(raw, `${page.name}: candles[${index}]`);
      byTime.set(candle.time, candle);
      if (oldest === null || candle.time < oldest.time) {
        oldest = { time: candle.time, nextBefore: Array.isArray(data) ? null : (data.nextBefore ?? null) };
      }
    });
  }
  const candles = [...byTime.values()].sort((a, b) => a.time - b.time);
  const currencies = new Set(candles.map((c) => c.currency).filter((c) => c !== null));
  if (currencies.size > 1) {
    throw new InputError(`candles mix currencies: ${[...currencies].join(', ')}`);
  }
  return { candles, nextBefore: oldest?.nextBefore ?? null };
}

function parseCandle(raw, where) {
  if (raw === null || typeof raw !== 'object') {
    throw new InputError(`${where} is not an object`);
  }
  const { timestamp } = raw;
  if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))) {
    throw new InputError(`${where}.timestamp is not a date-time`);
  }
  const num = (key) => {
    const value = raw[key];
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      throw new InputError(`${where}.${key} is not a number`);
    }
    return n;
  };
  const candle = {
    timestamp,
    time: Date.parse(timestamp),
    open: num('openPrice'),
    high: num('highPrice'),
    low: num('lowPrice'),
    close: num('closePrice'),
    volume: raw.volume === undefined || raw.volume === null ? 0 : num('volume'),
    currency: typeof raw.currency === 'string' ? raw.currency : null,
    decimals: Math.max(...['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map((k) => fractionDigits(raw[k]))),
  };
  if (candle.high < candle.low) {
    throw new InputError(`${where}: highPrice is below lowPrice`);
  }
  return candle;
}

function fractionDigits(value) {
  const match = /\.(\d+)/.exec(String(value));
  return match === null ? 0 : Math.min(match[1].length, 6);
}

function inferInterval(candles) {
  if (candles.length < 2) {
    return '1m';
  }
  const gaps = [];
  for (let i = 1; i < candles.length; i++) {
    gaps.push(candles[i].time - candles[i - 1].time);
  }
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  return median >= 20 * 3600_000 ? '1d' : '1m';
}

// ---------- model ----------

function buildChart(candles, { display, interval, symbol, lang }) {
  const sums = Object.fromEntries(MA_PERIODS.map((p) => [p, 0]));
  const all = candles.map((candle, i) => {
    const ma = {};
    for (const p of MA_PERIODS) {
      sums[p] += candle.close;
      if (i >= p) {
        sums[p] -= candles[i - p].close;
      }
      ma[p] = i >= p - 1 ? sums[p] / p : null;
    }
    return { ...candle, ma };
  });
  const rows = all.slice(-display);
  const offset = all.length - rows.length;
  rows.forEach((r, i) => {
    r.prevClose = offset + i > 0 ? all[offset + i - 1].close : null;
  });
  const missingMa = MA_PERIODS.filter((p) => rows.every((r) => r.ma[p] === null));
  const partialMa = MA_PERIODS.filter((p) => !missingMa.includes(p) && rows.some((r) => r.ma[p] === null));

  const warnings = [];
  const needed = display + Math.max(...MA_PERIODS) - 1;
  if (candles.length < needed) {
    warnings.push(`Only ${candles.length} candles; ${needed} are needed for every average on all ${display} displayed candles. Fetch more with --before <nextBefore> if the user needs them.`);
  }
  if (rows.length < display) {
    warnings.push(`Only ${rows.length} candles to display (asked for ${display}).`);
  }
  const step = interval === '1d' ? 86_400_000 : 60_000;
  const gaps = rows.slice(1).filter((r, i) => r.time - rows[i].time > step * (interval === '1d' ? 4 : 1.5)).length;
  if (gaps > 0) {
    warnings.push(`${gaps} gap(s) between displayed candles; averages count candles, not elapsed time.`);
  }

  const currency = rows.find((r) => r.currency !== null)?.currency ?? null;
  const utcOffset = offsetOf(rows.at(-1).timestamp);
  const decimals = Math.max(...rows.map((r) => r.decimals));
  return {
    rows,
    interval,
    symbol,
    lang,
    currency,
    utcOffset,
    decimals,
    missingMa,
    partialMa,
    warnings,
    generatedAt: nowInOffset(utcOffset),
  };
}

function summarizeRow(row) {
  const round = (v) => (v === null ? null : Math.round(v * 10_000) / 10_000);
  return {
    timestamp: row.timestamp,
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: row.volume,
    ma5: round(row.ma[5]),
    ma20: round(row.ma[20]),
    ma60: round(row.ma[60]),
  };
}

// ---------- time ----------

function offsetOf(timestamp) {
  const match = /(Z|[+-]\d{2}:?\d{2})$/.exec(timestamp);
  if (match === null || match[1] === 'Z') {
    return '+00:00';
  }
  const raw = match[1].replace(':', '');
  return `${raw.slice(0, 3)}:${raw.slice(3)}`;
}

function offsetMinutes(offset) {
  const sign = offset.startsWith('-') ? -1 : 1;
  return sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)));
}

function nowInOffset(offset) {
  const shifted = new Date(Date.now() + offsetMinutes(offset) * 60_000);
  return `${shifted.toISOString().slice(0, 19)}${offset}`;
}

// Wall-clock parts as written in the timestamp (already in the CLI's time zone).
function wallClock(timestamp) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(timestamp);
  if (match === null) {
    return { date: timestamp.slice(0, 10), md: timestamp.slice(5, 10), hm: '' };
  }
  const [, y, mo, d, h, mi] = match;
  return { date: `${y}-${mo}-${d}`, md: `${mo}-${d}`, hm: `${h}:${mi}`, compact: `${y}${mo}${d}-${h}${mi}` };
}

// ---------- formatting ----------

function niceStep(raw) {
  if (!(raw > 0)) {
    return 1;
  }
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  let nice = 10;
  if (f <= 1) {
    nice = 1;
  } else if (f <= 2) {
    nice = 2;
  } else if (f <= 2.5) {
    nice = 2.5;
  } else if (f <= 5) {
    nice = 5;
  }
  return nice * pow;
}

function decimalsOf(step) {
  for (let d = 0; d <= 8; d++) {
    const scaled = step * 10 ** d;
    if (Math.abs(Math.round(scaled) - scaled) < 1e-7) {
      return d;
    }
  }
  return 8;
}

function formatNumber(value, decimals) {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}

function formatVolume(value, lang) {
  if (lang === 'ko') {
    if (value === 0) {
      return '0주';
    }
    if (value >= 1e8) {
      return `${(value / 1e8).toFixed(1)}억`;
    }
    if (value >= 1e4) {
      return `${(value / 1e4).toFixed(1)}만`;
    }
    return `${formatNumber(value, 0)}주`;
  }
  if (value === 0) {
    return '0';
  }
  if (value >= 1e9) {
    return `${(value / 1e9).toFixed(1)}B`;
  }
  if (value >= 1e6) {
    return `${(value / 1e6).toFixed(1)}M`;
  }
  if (value >= 1e3) {
    return `${(value / 1e3).toFixed(1)}K`;
  }
  return formatNumber(value, 0);
}

function esc(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// ---------- rendering ----------

function priceScale(rows) {
  const lo = Math.min(...rows.map((r) => r.low));
  const hi = Math.max(...rows.map((r) => r.high));
  const range = hi - lo || Math.abs(hi) * 0.01 || 1;
  const pad = range * 0.05;
  const step = niceStep((range + 2 * pad) / 6);
  const min = Math.floor((lo - pad) / step) * step;
  const max = Math.ceil((hi + pad) / step) * step;
  return { min, max, step };
}

function volumeScale(rows) {
  const top = Math.max(...rows.map((r) => r.volume));
  const step = niceStep(top / 3 || 1);
  return { max: Math.max(step, Math.ceil(top / step) * step), step };
}

function renderSvg(chart, { interactive }) {
  const { rows, lang, interval } = chart;
  const t = TEXT[lang];
  const plotW = W - LEFT - RIGHT;
  const slot = plotW / rows.length;
  const xAt = (i) => LEFT + slot * (i + 0.5);
  const ps = priceScale(rows);
  const yP = (v) => PRICE_BOTTOM - ((v - ps.min) / (ps.max - ps.min)) * (PRICE_BOTTOM - PRICE_TOP);
  const vs = volumeScale(rows);
  const yV = (v) => VOL_BOTTOM - (v / vs.max) * (VOL_BOTTOM - VOL_TOP);
  const axisDecimals = decimalsOf(ps.step);
  const tipDecimals = Math.max(chart.decimals, 0);
  const maDecimals = Math.max(chart.decimals, 2);
  const out = [];

  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${chart.symbol} ${t.title[interval]}`)}">`);
  out.push(`<style>
  .bg { fill: #ffffff; }
  .grid { stroke: #e9ecef; stroke-width: 1; }
  .axis { stroke: #ced4da; stroke-width: 1; }
  text { font-family: -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', 'Segoe UI', sans-serif; fill: #495057; font-size: 12px; }
  .title { font-size: 18px; font-weight: 600; fill: #212529; }
  .sub { font-size: 13px; fill: #6c757d; }
  .note { font-size: 11px; fill: #868e96; }
  .hit { fill: transparent; }
  .hit:hover { fill: rgba(134, 142, 150, 0.12); }
  .cross { stroke: #868e96; stroke-width: 1; stroke-dasharray: 3 3; pointer-events: none; }${interactive ? `
  @media (prefers-color-scheme: dark) {
    .bg { fill: #151515; }
    .grid { stroke: #2b2b2b; }
    .axis { stroke: #444; }
    text { fill: #c1c2c5; }
    .title { fill: #f1f3f5; }
    .sub, .note { fill: #909296; }
    .hit:hover { fill: rgba(200, 200, 200, 0.10); }
  }` : ''}
</style>`);
  out.push(`<rect class="bg" x="0" y="0" width="${W}" height="${H}"/>`);
  out.push(`<defs><clipPath id="price-clip"><rect x="${LEFT}" y="${PRICE_TOP}" width="${plotW}" height="${PRICE_BOTTOM - PRICE_TOP}"/></clipPath></defs>`);

  // Title and range.
  const first = wallClock(rows[0].timestamp);
  const last = wallClock(rows.at(-1).timestamp);
  const fmt = (wc) => (interval === '1d' ? wc.date : `${wc.date} ${wc.hm}`);
  const end = interval !== '1d' && first.date === last.date ? last.hm : fmt(last);
  const currencyLabel = chart.currency === null ? '' : ` · ${chart.currency}`;
  out.push(`<text class="title" x="${LEFT}" y="30">${esc(`${chart.symbol} · ${t.title[interval]}`)}</text>`);
  out.push(`<text class="sub" x="${LEFT}" y="52">${esc(`${fmt(first)} – ${end} (UTC${chart.utcOffset})${currencyLabel}`)}</text>`);

  // Price grid and axis.
  const priceTicks = Math.round((ps.max - ps.min) / ps.step);
  for (let k = 0; k <= priceTicks; k++) {
    const v = ps.min + k * ps.step;
    const y = yP(v).toFixed(1);
    out.push(`<line class="grid" x1="${LEFT}" x2="${W - RIGHT}" y1="${y}" y2="${y}"/>`);
    out.push(`<text x="${LEFT - 8}" y="${y}" text-anchor="end" dominant-baseline="middle">${esc(formatNumber(v, axisDecimals))}</text>`);
  }
  if (chart.currency !== null) {
    out.push(`<text class="note" x="${LEFT - 8}" y="${PRICE_TOP - 12}" text-anchor="end">${esc(chart.currency)}</text>`);
  }

  // Volume grid and axis.
  const volTicks = Math.round(vs.max / vs.step);
  for (let k = 0; k <= volTicks; k++) {
    const v = k * vs.step;
    const y = yV(v).toFixed(1);
    out.push(`<line class="grid" x1="${LEFT}" x2="${W - RIGHT}" y1="${y}" y2="${y}"/>`);
    out.push(`<text x="${LEFT - 8}" y="${y}" text-anchor="end" dominant-baseline="middle">${esc(formatVolume(v, lang))}</text>`);
  }
  out.push(`<text class="note" x="${LEFT + 4}" y="${VOL_TOP - 12}">${esc(t.volume)}</text>`);
  out.push(`<line class="axis" x1="${LEFT}" x2="${LEFT}" y1="${PRICE_TOP}" y2="${PRICE_BOTTOM}"/>`);
  out.push(`<line class="axis" x1="${LEFT}" x2="${LEFT}" y1="${VOL_TOP}" y2="${VOL_BOTTOM}"/>`);

  // Candles, volume bars and hover titles.
  const bodyW = Math.max(1, Math.min(18, slot * 0.62));
  rows.forEach((r, i) => {
    const x = xAt(i);
    const color = r.close >= r.open ? COLORS.up : COLORS.down;
    const top = yP(Math.max(r.open, r.close));
    const bottom = yP(Math.min(r.open, r.close));
    out.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${yP(r.high).toFixed(1)}" y2="${yP(r.low).toFixed(1)}" stroke="${color}" stroke-width="1"/>`);
    out.push(`<rect x="${(x - bodyW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${Math.max(1, bottom - top).toFixed(1)}" fill="${color}"/>`);
    const vy = yV(r.volume);
    out.push(`<rect x="${(x - bodyW / 2).toFixed(1)}" y="${vy.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${Math.max(0, VOL_BOTTOM - vy).toFixed(1)}" fill="${color}" fill-opacity="0.75"/>`);
  });

  // Moving averages, broken where a value is not available.
  for (const p of MA_PERIODS) {
    let d = '';
    let pen = false;
    rows.forEach((r, i) => {
      const v = r.ma[p];
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${xAt(i).toFixed(1)} ${yP(v).toFixed(1)} `;
      pen = true;
    });
    if (d !== '') {
      out.push(`<path d="${d.trim()}" fill="none" stroke="${COLORS[`ma${p}`]}" stroke-width="1.8" stroke-linejoin="round" clip-path="url(#price-clip)"/>`);
    }
  }

  // X labels.
  const every = Math.max(1, Math.ceil(rows.length / 8));
  rows.forEach((r, i) => {
    if (i % every !== 0 && i !== rows.length - 1) {
      return;
    }
    if (i !== rows.length - 1 && rows.length - 1 - i < every / 2) {
      return;
    }
    const wc = wallClock(r.timestamp);
    const label = interval === '1d' ? wc.md : wc.hm;
    const x = xAt(i).toFixed(1);
    out.push(`<text x="${x}" y="${PRICE_BOTTOM + 16}" text-anchor="middle">${esc(label)}</text>`);
    out.push(`<text x="${x}" y="${VOL_BOTTOM + 16}" text-anchor="middle">${esc(label)}</text>`);
  });

  // Hover areas with per-candle details: a native title in the SVG file,
  // and a data index for the HTML page's own tooltip and crosshair.
  if (interactive) {
    out.push(`<line id="crosshair" class="cross" x1="0" x2="0" y1="${PRICE_TOP}" y2="${VOL_BOTTOM}" visibility="hidden"/>`);
  }
  rows.forEach((r, i) => {
    const hit = `class="hit" x="${(LEFT + slot * i).toFixed(1)}" y="${PRICE_TOP}" width="${slot.toFixed(1)}" height="${VOL_BOTTOM - PRICE_TOP}"`;
    if (interactive) {
      out.push(`<rect ${hit} data-i="${i}" data-x="${xAt(i).toFixed(1)}"/>`);
      return;
    }
    const wc = wallClock(r.timestamp);
    const when = interval === '1d' ? wc.date : `${wc.date} ${wc.hm}`;
    const mas = MA_PERIODS.map((p) => `${t.ma(p)} ${r.ma[p] === null ? t.missing : formatNumber(r.ma[p], maDecimals)}`).join('  ');
    const tip = `${when}\n${t.open} ${formatNumber(r.open, tipDecimals)}  ${t.high} ${formatNumber(r.high, tipDecimals)}  ${t.low} ${formatNumber(r.low, tipDecimals)}  ${t.close} ${formatNumber(r.close, tipDecimals)}\n${t.volume} ${formatNumber(r.volume, 0)}\n${mas}`;
    out.push(`<rect ${hit}><title>${esc(tip)}</title></rect>`);
  });

  // Legend below the chart.
  const legend = [
    { kind: 'box', color: COLORS.up, label: t.up },
    { kind: 'box', color: COLORS.down, label: t.down },
    ...MA_PERIODS.map((p) => ({
      kind: 'line',
      color: COLORS[`ma${p}`],
      label: chart.missingMa.includes(p) ? `${t.ma(p)} (${t.missing})` : t.ma(p),
    })),
  ];
  let lx = LEFT;
  const ly = 572;
  for (const item of legend) {
    if (item.kind === 'box') {
      out.push(`<rect x="${lx}" y="${ly - 6}" width="12" height="12" fill="${item.color}"/>`);
    } else {
      out.push(`<line x1="${lx}" x2="${lx + 18}" y1="${ly}" y2="${ly}" stroke="${item.color}" stroke-width="2.5"/>`);
    }
    const tx = lx + (item.kind === 'box' ? 18 : 24);
    out.push(`<text x="${tx}" y="${ly}" dominant-baseline="middle">${esc(item.label)}</text>`);
    lx = tx + item.label.length * 9 + 22;
  }

  const gen = wallClock(chart.generatedAt);
  out.push(`<text class="note" x="${LEFT}" y="606">${esc(`${t.generated} ${gen.date} ${gen.hm} (UTC${chart.utcOffset}) · ${t.forming} · ${t.noRefresh}`)}</text>`);
  out.push('</svg>');
  return `${out.join('\n')}\n`;
}

// Per-candle values for the HTML tooltip, formatted here so the page only displays them.
function tooltipData(chart) {
  const t = TEXT[chart.lang];
  const minDigits = chart.currency === 'KRW' ? 0 : Math.min(2, chart.decimals);
  const price = (v) =>
    new Intl.NumberFormat('en-US', { minimumFractionDigits: minDigits, maximumFractionDigits: chart.decimals }).format(v);
  const maPrice = (v) =>
    new Intl.NumberFormat('en-US', { minimumFractionDigits: minDigits, maximumFractionDigits: Math.max(chart.decimals, 2) }).format(v);
  return chart.rows.map((r) => {
    const wc = wallClock(r.timestamp);
    let change = null;
    if (r.prevClose !== null && r.prevClose !== 0) {
      const diff = r.close - r.prevClose;
      const pct = (diff / r.prevClose) * 100;
      const sign = diff > 0 ? '+' : '';
      change = {
        text: `${sign}${price(diff)} (${sign}${pct.toFixed(2)}%)`,
        dir: Math.sign(diff),
      };
    }
    return {
      when: chart.interval === '1d' ? wc.date : `${wc.date} ${wc.hm}`,
      up: r.close >= r.open,
      items: [
        { label: t.openLong, value: price(r.open) },
        { label: t.highLong, value: price(r.high) },
        { label: t.lowLong, value: price(r.low) },
        { label: t.closeLong, value: price(r.close) },
        { label: t.change, value: change === null ? '–' : change.text, dir: change?.dir ?? 0 },
        { label: t.volume, value: formatNumber(r.volume, 0) },
        ...MA_PERIODS.map((p) => ({
          label: t.ma(p),
          value: r.ma[p] === null ? t.missing : maPrice(r.ma[p]),
          color: COLORS[`ma${p}`],
        })),
      ],
    };
  });
}

function renderHtml(chart) {
  const template = readFileSync(new URL('../assets/candle-chart.html', import.meta.url), 'utf8');
  const title = `${chart.symbol} · ${TEXT[chart.lang].title[chart.interval]}`;
  return template
    .replace('__LANG__', () => chart.lang)
    .replace('__TITLE__', () => esc(title))
    .replace('__SVG__', () => renderSvg(chart, { interactive: true }))
    .replace('__TIPS__', () => JSON.stringify(tooltipData(chart)).replaceAll('<', '\\u003c'));
}

// ---------- output ----------

function outputBase(out, symbol, interval, latest) {
  if (out !== undefined) {
    return out.replace(/\.(svg|png|html)$/i, '');
  }
  const safe = symbol.replace(/[^A-Za-z0-9._-]/g, '_') || 'chart';
  const stamp = wallClock(latest.timestamp).compact ?? String(latest.time);
  return join(tmpdir(), 'toss-invest-cli-charts', `${safe}-${interval}-${stamp}`);
}

function onPath(name) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir !== '' && existsSync(join(dir, name))) {
      return join(dir, name);
    }
  }
  return null;
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const path of candidates) {
    if (path !== undefined && path !== '' && existsSync(path)) {
      return path;
    }
  }
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    const found = onPath(name);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

function made(pngPath) {
  return existsSync(pngPath) && statSync(pngPath).size > 0;
}

function run(cmd, cmdArgs) {
  const result = spawnSync(cmd, cmdArgs, { stdio: 'ignore', timeout: 60_000 });
  return result.status === 0;
}

// Tries each rasterizer in turn; returns the name of the one that worked, or null.
function rasterize(svgPath, pngPath) {
  rmSync(pngPath, { force: true });

  const chrome = findChrome();
  if (chrome !== null) {
    const profile = mkdtempSync(join(tmpdir(), 'render-chart-'));
    try {
      run(chrome, [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        // Keep Chrome from updating itself or its components during the one-off screenshot.
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--no-service-autorun',
        '--disable-features=MediaRouter,OptimizationHints',
        `--user-data-dir=${profile}`,
        `--screenshot=${pngPath}`,
        `--window-size=${W},${H}`,
        '--force-device-scale-factor=2',
        pathToFileURL(svgPath).href,
      ]);
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
    if (made(pngPath)) {
      return 'chrome';
    }
  }

  const rsvg = onPath('rsvg-convert');
  if (rsvg !== null && run(rsvg, ['-z', '2', '-o', pngPath, svgPath]) && made(pngPath)) {
    return 'rsvg-convert';
  }

  const magick = onPath('magick');
  if (magick !== null && run(magick, ['-density', '192', svgPath, pngPath]) && made(pngPath)) {
    return 'magick';
  }

  if (process.platform === 'darwin' && existsSync('/usr/bin/qlmanage')) {
    const dir = mkdtempSync(join(tmpdir(), 'render-chart-ql-'));
    try {
      run('/usr/bin/qlmanage', ['-t', '-s', String(W * 2), '-o', dir, svgPath]);
      const thumb = join(dir, `${basename(svgPath)}.png`);
      if (made(thumb)) {
        renameSync(thumb, pngPath);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    if (made(pngPath)) {
      return 'qlmanage';
    }
  }
  return null;
}

try {
  main();
} catch (error) {
  process.stderr.write(`Error: ${error instanceof InputError ? error.message : error.stack}\n`);
  process.exitCode = 1;
}
