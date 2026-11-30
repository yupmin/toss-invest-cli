import { InvalidArgumentError } from 'commander';

export function parseDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new InvalidArgumentError('must be a date like 2026-09-01.');
  }
  return value;
}

export function parseDateTime(value: string): string {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    throw new InvalidArgumentError('must be a date-time with an offset like 2026-09-01T09:00:00+09:00.');
  }
  return value;
}

export function countParser(max: number): (value: string) => number {
  return (value) => {
    const count = Number(value);
    if (!Number.isInteger(count) || count < 1 || count > max) {
      throw new InvalidArgumentError(`must be an integer from 1 to ${String(max)}.`);
    }
    return count;
  };
}

export const parseLimit = countParser(100);

export function parseDecimal(value: string): string {
  if (!/^\d+(\.\d+)?$/.test(value)) {
    throw new InvalidArgumentError('must be a number like 10 or 1.5.');
  }
  return value;
}

export function parseDecimalNumber(value: string): number {
  return Number(parseDecimal(value));
}

export function enumParser<T extends string>(values: readonly T[]): (value: string) => T {
  return (value) => {
    const upper = value.toUpperCase();
    const match = values.find((candidate) => candidate.toUpperCase() === upper);
    if (match === undefined) {
      throw new InvalidArgumentError(`use one of ${values.join(', ')}.`);
    }
    return match;
  };
}
