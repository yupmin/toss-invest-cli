import { InvalidArgumentError } from 'commander';

export function parseDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new InvalidArgumentError('must be a date like 2026-09-01.');
  }
  return value;
}

export function parseLimit(value: string): number {
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new InvalidArgumentError('must be an integer from 1 to 100.');
  }
  return limit;
}

export function parseDecimal(value: string): string {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new InvalidArgumentError('must be a number like 10 or 1.5.');
  return value;
}

export function enumParser<T extends string>(values: readonly T[]): (value: string) => T {
  return (value) => {
    const upper = value.toUpperCase();
    const match = values.find((candidate) => candidate === upper);
    if (match === undefined) throw new InvalidArgumentError(`use one of ${values.join(', ')}.`);
    return match;
  };
}
