/**
 * Report periods. A day here is a calendar day in the restaurant's timezone,
 * written "YYYY-MM-DD", and both ends of a range are included.
 */

import { fromZonedTime } from "date-fns-tz";

export type DateRange = { from: string; to: string };

export const PERIODS = ["today", "week", "month", "custom"] as const;
export type PeriodKey = (typeof PERIODS)[number];

export function localDay(instant: Date, timezone: string): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  // Rejects 31 February, which Date would otherwise roll into March.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** 0 = Monday ... 6 = Sunday. */
export function weekdayFromMonday(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

function lastDayOfMonth(month: string): string {
  const [year = 0, number = 0] = month.split("-").map(Number);
  // Day 0 of the next month is the last day of this one.
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

export function addMonths(month: string, count: number): string {
  const [year = 0, number = 0] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + count, 1)).toISOString().slice(0, 7);
}

export function periodRange(key: PeriodKey, today: string, custom: { from?: string; to?: string } = {}): DateRange {
  if (key === "week") {
    const from = addDays(today, -weekdayFromMonday(today));
    return { from, to: addDays(from, 6) };
  }
  if (key === "month") {
    const month = today.slice(0, 7);
    return { from: `${month}-01`, to: lastDayOfMonth(month) };
  }
  if (key === "custom") {
    const from = isDay(custom.from) ? custom.from : today;
    const to = isDay(custom.to) ? custom.to : today;
    return from <= to ? { from, to } : { from: to, to: from };
  }
  return { from: today, to: today };
}

/** The business's VAT quarters end in April, July, October and January. */
export function vatQuarterEnd(month: string): string {
  const number = Number(month.slice(5));
  // November and December run on into next January.
  return addMonths(month, Math.ceil((number - 1) / 3) * 3 + 1 - number);
}

/** The three months ending with `month` ("YYYY-MM"). */
export function quarterEnding(month: string): DateRange {
  return { from: `${addMonths(month, -2)}-01`, to: lastDayOfMonth(month) };
}

export function isMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** The instants a range covers: from `start`, up to but not including `end`. */
export function rangeInstants(range: DateRange, timezone: string): { start: Date; end: Date } {
  return {
    start: fromZonedTime(`${range.from}T00:00:00`, timezone),
    end: fromZonedTime(`${addDays(range.to, 1)}T00:00:00`, timezone),
  };
}
