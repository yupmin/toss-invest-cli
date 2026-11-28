export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * IANA zones from the ICU data bundled with Node, plus `UTC` and the system
 * zone, which ICU may list under another name.
 */
export function timeZoneChoices(system = systemTimeZone()): string[] {
  return [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', system])].sort();
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, format);
  }
  return format;
}

interface WallClock {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

function wallClock(epochMs: number, timeZone: string): WallClock {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(epochMs)
      .map((part) => [part.type, part.value]),
  );
  return parts as unknown as WallClock;
}

/** How far `timeZone`'s wall clock is ahead of UTC at `epochMs`. */
function offsetMs(epochMs: number, timeZone: string): number {
  const wall = wallClock(epochMs, timeZone);
  const asUtc = Date.UTC(
    Number(wall.year),
    Number(wall.month) - 1,
    Number(wall.day),
    Number(wall.hour),
    Number(wall.minute),
    Number(wall.second),
  );
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

function formatOffset(offset: number): string {
  const minutes = Math.round(Math.abs(offset) / 60_000);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${offset < 0 ? '-' : '+'}${hh}:${mm}`;
}

/** ISO 8601 with the zone's offset, e.g. `2026-09-30T17:30:00-04:00`. */
export function formatIso(epochMs: number, timeZone: string): string {
  const wall = wallClock(epochMs, timeZone);
  const ms = ((epochMs % 1000) + 1000) % 1000;
  const fraction = ms === 0 ? '' : `.${String(ms).padStart(3, '0')}`;
  return (
    `${wall.year}-${wall.month}-${wall.day}T${wall.hour}:${wall.minute}:${wall.second}` +
    `${fraction}${formatOffset(offsetMs(epochMs, timeZone))}`
  );
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Rewrites every ISO 8601 date-time string in an API result into `timeZone`.
 * Calendar dates (`YYYY-MM-DD`) name a day, not an instant, so they stay.
 */
export function localizeDateTimes(value: unknown, timeZone: string): unknown {
  if (typeof value === 'string') {
    return ISO_DATE_TIME.test(value) ? formatIso(Date.parse(value), timeZone) : value;
  }
  if (Array.isArray(value)) return value.map((item: unknown) => localizeDateTimes(item, timeZone));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, localizeDateTimes(item, timeZone)]),
    );
  }
  return value;
}
