/**
 * Turns the two time boxes of the opening-hours form into stored minutes.
 * Returns a message for the owner instead of throwing: a typo here must never
 * crash the page. A closing time of 00:00 means midnight at the end of the day.
 */

import { parseHHMM } from "./time";

export type Hours = { opensAt: number; closesAt: number };

export function parseOpenHours(opens: string, closes: string): Hours | { error: string } {
  const format = /^([01]?\d|2[0-3]):[0-5]\d$/;
  if (!format.test(opens) || !format.test(closes)) {
    return { error: "fill in both the opening and closing time." };
  }
  const opensAt = parseHHMM(opens);
  const closesAt = parseHHMM(closes) || 24 * 60;
  if (closesAt <= opensAt) {
    return { error: "closing time must be later than opening time. Closing after midnight isn't supported." };
  }
  return { opensAt, closesAt };
}
