/**
 * The sums behind the Reports pages, with no database in them so they can be
 * tested directly.
 *
 * Rules:
 * - Only live Stripe payments count. Test-mode orders are practice data.
 * - A sale counts when the card was charged, a refund on the day it was made.
 * - VAT is worked out per order line at the rate saved on that line.
 */

import { vatFromGross } from "@/lib/money";
import { localDay, weekdayFromMonday } from "@/lib/report-period";

export type PaymentRecord = {
  orderId: string;
  orderNumber: string;
  /** False for Stripe test mode, null if the payment doesn't say. */
  livemode: boolean | null;
  placedAt: Date;
  chargedAt: Date;
  capturedCents: number;
  refundedCents: number;
  deliveryFeeCents: number;
  discountCents: number;
  vatTotalCents: number;
  updatedAt: Date;
  items: Array<{
    name: string;
    menuNumber: number | null;
    quantity: number;
    lineTotalCents: number;
    vatRateBps: number;
  }>;
  /** The refunded total after each change, oldest first. */
  refundTotals: Array<{ at: Date; totalCents: number }>;
};

export type RateAmount = { rateBps: number; grossCents: number; vatCents: number };

export type Money = { grossCents: number; netCents: number; vatCents: number };

export type Window = { start: Date; end: Date };

const within = (instant: Date, { start, end }: Window) => instant >= start && instant < end;

const sum = <T>(list: T[], pick: (item: T) => number) => list.reduce((total, item) => total + pick(item), 0);

/** Rates a delivery fee may have been charged at. The order doesn't save which. */
const DELIVERY_RATES = [900, 1900, 500];

/** One order's sale, split by VAT rate. */
export function saleByRate(record: PaymentRecord): { rates: RateAmount[]; problems: string[] } {
  const problems: string[] = [];
  const itemsTotal = sum(record.items, (item) => item.lineTotalCents);

  // A discount is shared over the lines in proportion; the odd cent left over
  // by rounding goes to the largest line.
  const shares = record.items.map((item) =>
    itemsTotal === 0 ? 0 : Math.round((record.discountCents * item.lineTotalCents) / itemsTotal),
  );
  const largest = record.items.reduce(
    (best, item, i) => (item.lineTotalCents > (record.items[best]?.lineTotalCents ?? 0) ? i : best),
    0,
  );
  if (shares.length > 0) shares[largest] = (shares[largest] ?? 0) + record.discountCents - sum(shares, (s) => s);

  const lines = record.items.map((item, i) => {
    const grossCents = item.lineTotalCents - (shares[i] ?? 0);
    return { rateBps: item.vatRateBps, grossCents, vatCents: vatFromGross(grossCents, item.vatRateBps) };
  });

  const itemsVat = sum(lines, (line) => line.vatCents);
  if (record.deliveryFeeCents > 0) {
    // The order's saved VAT total tells us which rate the fee was charged at.
    const feeVat = record.vatTotalCents - itemsVat;
    const rateBps = DELIVERY_RATES.find((rate) => vatFromGross(record.deliveryFeeCents, rate) === feeVat);
    if (rateBps === undefined) problems.push("the delivery fee's VAT rate can't be told from the order");
    lines.push({
      rateBps: rateBps ?? DELIVERY_RATES[0]!,
      grossCents: record.deliveryFeeCents,
      vatCents: vatFromGross(record.deliveryFeeCents, rateBps ?? DELIVERY_RATES[0]!),
    });
  }

  if (sum(lines, (line) => line.grossCents) !== record.capturedCents) {
    problems.push("the amount charged differs from the order's lines");
  }
  if (sum(lines, (line) => line.vatCents) !== record.vatTotalCents) {
    problems.push("the VAT differs from the total saved on the order");
  }

  const rates = [...new Set(lines.map((line) => line.rateBps))]
    .sort((a, b) => a - b)
    .map((rateBps) => {
      const same = lines.filter((line) => line.rateBps === rateBps);
      return { rateBps, grossCents: sum(same, (l) => l.grossCents), vatCents: sum(same, (l) => l.vatCents) };
    });
  return { rates, problems };
}

/**
 * How much of each rate has been given back once `refundedCents` of the order
 * is refunded: in proportion to the sale, adding up to the cent. A full refund
 * gives back exactly the sale's VAT.
 */
export function refundByRate(sale: RateAmount[], refundedCents: number): RateAmount[] {
  const saleGross = sum(sale, (rate) => rate.grossCents);
  if (saleGross === 0) return sale.map((rate) => ({ ...rate, grossCents: 0, vatCents: 0 }));

  const parts = sale.map((rate) => {
    const exact = (refundedCents * rate.grossCents) / saleGross;
    return { rate, gross: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = refundedCents - sum(parts, (part) => part.gross);
  for (const part of [...parts].sort((a, b) => b.remainder - a.remainder)) {
    if (left <= 0) break;
    part.gross += 1;
    left -= 1;
  }

  return parts.map(({ rate, gross }) => ({
    rateBps: rate.rateBps,
    grossCents: gross,
    vatCents: rate.grossCents === 0 ? 0 : Math.round((rate.vatCents * gross) / rate.grossCents),
  }));
}

export type RefundChange = { at: Date; amountCents: number; rates: RateAmount[] };

/**
 * Each refund on an order, from the running totals. A refund that later bounced
 * shows as a negative one.
 */
export function refundChanges(record: PaymentRecord): { changes: RefundChange[]; problems: string[] } {
  const problems: string[] = [];
  const totals = [...record.refundTotals];
  if ((totals.at(-1)?.totalCents ?? 0) !== record.refundedCents) {
    totals.push({ at: record.updatedAt, totalCents: record.refundedCents });
    problems.push("a refund has no date of its own, so it is dated by the payment's last update");
  }

  const sale = saleByRate(record).rates;
  const changes: RefundChange[] = [];
  let before = 0;
  for (const { at, totalCents } of totals) {
    if (totalCents === before) continue;
    const earlier = refundByRate(sale, before);
    changes.push({
      at,
      amountCents: totalCents - before,
      rates: refundByRate(sale, totalCents).map((rate, i) => ({
        rateBps: rate.rateBps,
        grossCents: rate.grossCents - (earlier[i]?.grossCents ?? 0),
        vatCents: rate.vatCents - (earlier[i]?.vatCents ?? 0),
      })),
    });
    before = totalCents;
  }
  return { changes, problems };
}

// ------------------------------------------------------------- VAT statement

export type StatementEntry = {
  type: "sale" | "refund";
  at: Date;
  orderNumber: string;
  soldAt: Date;
  rateBps: number;
  /** Negative for a refund. */
  grossCents: number;
  vatCents: number;
};

export type StatementRefund = {
  at: Date;
  orderNumber: string;
  soldAt: Date;
  amountCents: number;
  vatCents: number;
  /** The sale belongs to an earlier period than the refund. */
  earlierPeriod: boolean;
};

export type Statement = {
  rates: Array<{ rateBps: number; sales: Money; refunds: Money; total: Money }>;
  totals: { sales: Money; refunds: Money; total: Money };
  salesCount: number;
  refunds: StatementRefund[];
  entries: StatementEntry[];
  warnings: string[];
};

const money = (list: Array<{ grossCents: number; vatCents: number }>): Money => {
  const grossCents = sum(list, (item) => item.grossCents);
  const vatCents = sum(list, (item) => item.vatCents);
  return { grossCents, netCents: grossCents - vatCents, vatCents };
};

const minus = (a: Money, b: Money): Money => ({
  grossCents: a.grossCents - b.grossCents,
  netCents: a.netCents - b.netCents,
  vatCents: a.vatCents - b.vatCents,
});

export function buildStatement(records: PaymentRecord[], window: Window): Statement {
  const sales: RateAmount[] = [];
  const given: RateAmount[] = [];
  const entries: StatementEntry[] = [];
  const refunds: StatementRefund[] = [];
  const warnings: string[] = [];
  let salesCount = 0;

  for (const record of records) {
    const { orderNumber, chargedAt: soldAt } = record;
    if (record.livemode === null) {
      warnings.push(`${orderNumber}: left out, because the payment doesn't say whether it was real or a test.`);
    }
    if (record.livemode !== true) continue;

    const problems = new Set<string>();

    if (within(soldAt, window)) {
      const sale = saleByRate(record);
      sale.problems.forEach((problem) => problems.add(problem));
      salesCount += 1;
      sales.push(...sale.rates);
      entries.push(...sale.rates.map((rate) => ({ type: "sale" as const, at: soldAt, orderNumber, soldAt, ...rate })));
    }

    const refunded = refundChanges(record);
    for (const change of refunded.changes.filter((c) => within(c.at, window))) {
      refunded.problems.forEach((problem) => problems.add(problem));
      given.push(...change.rates);
      refunds.push({
        at: change.at,
        orderNumber,
        soldAt,
        amountCents: change.amountCents,
        vatCents: sum(change.rates, (rate) => rate.vatCents),
        earlierPeriod: soldAt < window.start,
      });
      entries.push(
        ...change.rates
          .filter((rate) => rate.grossCents !== 0)
          .map((rate) => ({
            type: "refund" as const,
            at: change.at,
            orderNumber,
            soldAt,
            rateBps: rate.rateBps,
            grossCents: -rate.grossCents,
            vatCents: -rate.vatCents,
          })),
      );
    }

    warnings.push(...[...problems].map((problem) => `${orderNumber}: ${problem}.`));
  }

  const rates = [...new Set([...sales, ...given].map((rate) => rate.rateBps))]
    .sort((a, b) => a - b)
    .map((rateBps) => {
      const sold = money(sales.filter((r) => r.rateBps === rateBps));
      const back = money(given.filter((r) => r.rateBps === rateBps));
      return { rateBps, sales: sold, refunds: back, total: minus(sold, back) };
    });

  const sold = money(sales);
  const back = money(given);

  return {
    rates,
    totals: { sales: sold, refunds: back, total: minus(sold, back) },
    salesCount,
    refunds: refunds.sort((a, b) => a.at.getTime() - b.at.getTime()),
    entries: entries.sort((a, b) => a.at.getTime() - b.at.getTime()),
    warnings,
  };
}

// --------------------------------------------------------------- performance

export type Performance = {
  salesCents: number;
  refundsCents: number;
  netCents: number;
  /** Orders charged in the period and not since refunded in full. */
  orderCount: number;
  averageCents: number;
  refundCount: number;
  bestSellers: Array<{ name: string; menuNumber: number | null; quantity: number; salesCents: number }>;
  /** Monday first. */
  weekdays: Array<{ day: number; orders: number; salesCents: number }>;
  /** From the first hour with an order to the last. */
  hours: Array<{ hour: number; orders: number; salesCents: number }>;
};

export function buildPerformance(records: PaymentRecord[], window: Window, timezone: string): Performance {
  const live = records.filter((record) => record.livemode === true);
  const sold = live.filter((record) => within(record.chargedAt, window));
  const orders = sold.filter((record) => record.refundedCents < record.capturedCents);
  const changes = live.flatMap((record) => refundChanges(record).changes).filter((c) => within(c.at, window));

  const salesCents = sum(sold, (record) => record.capturedCents);
  const refundsCents = sum(changes, (change) => change.amountCents);

  const dishes = new Map<string, Performance["bestSellers"][number]>();
  for (const item of orders.flatMap((record) => record.items)) {
    const dish = dishes.get(item.name) ?? { name: item.name, menuNumber: item.menuNumber, quantity: 0, salesCents: 0 };
    dish.quantity += item.quantity;
    dish.salesCents += item.lineTotalCents;
    dishes.set(item.name, dish);
  }

  const hourOf = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" });
  // Busy times go by when the customer ordered, not when the kitchen accepted.
  const placed = orders.map((record) => ({
    day: weekdayFromMonday(localDay(record.placedAt, timezone)),
    hour: Number(hourOf.format(record.placedAt)),
    cents: record.capturedCents,
  }));
  const bucket = (matching: typeof placed) => ({
    orders: matching.length,
    salesCents: sum(matching, (order) => order.cents),
  });

  const usedHours = placed.map((order) => order.hour);
  const first = Math.min(...usedHours);
  const last = Math.max(...usedHours);

  return {
    salesCents,
    refundsCents,
    netCents: salesCents - refundsCents,
    orderCount: orders.length,
    averageCents: orders.length === 0 ? 0 : Math.round(sum(orders, (r) => r.capturedCents) / orders.length),
    refundCount: changes.filter((change) => change.amountCents > 0).length,
    bestSellers: [...dishes.values()]
      .sort((a, b) => b.quantity - a.quantity || b.salesCents - a.salesCents || a.name.localeCompare(b.name))
      .slice(0, 10),
    weekdays: Array.from({ length: 7 }, (_, day) => ({ day, ...bucket(placed.filter((o) => o.day === day)) })),
    hours:
      placed.length === 0
        ? []
        : Array.from({ length: last - first + 1 }, (_, i) => ({
            hour: first + i,
            ...bucket(placed.filter((o) => o.hour === first + i)),
          })),
  };
}
