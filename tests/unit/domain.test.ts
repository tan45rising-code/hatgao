/**
 * Domain logic tests.
 *
 * Written as a plain runnable script rather than a Vitest suite, because the
 * sandbox cannot install packages yet. `npx tsx tests/unit/domain.test.ts`
 * runs them today; they convert to Vitest with a find-and-replace once npm
 * access returns.
 */

import assert from "node:assert/strict";

import { createDroppedRetry, withConnectTimeout } from "../../src/server/db-retry.ts";

import {
  formatCents,
  grossFromNet,
  parsePriceToCents,
  percentageOf,
  vatFromGross,
  netFromGross,
} from "../../src/lib/money.ts";

import {
  DEFAULT_WOLT_FEE_CONFIG,
  estimateWoltCost,
  quoteDeliveryFee,
  straightLineMetres,
  type DeliveryPricingRule,
} from "../../src/server/pricing/delivery-fee.ts";

import { offerLines } from "../../src/lib/offers.ts";

import {
  priceOrder,
  type PricingContext,
  type PricedProduct,
  type PricingResult,
} from "../../src/server/pricing/order-total.ts";

import {
  assertTransition,
  canTransition,
  cancellationIncursWoltFee,
  InvalidTransitionError,
  isTerminal,
  ORDER_TRANSITIONS,
  statusAfterReady,
  type OrderStatus,
} from "../../src/server/orders/state-machine.ts";

import {
  actionForWoltError,
  applyWoltEvent,
  shouldRetryHttpStatus,
  WOLT_MAX_RETRIES,
} from "../../src/server/delivery/wolt/events.ts";

import {
  getAvailability,
  suggestedPrepMinutes,
  toLocalMoment,
  nextLocalMidnightUtc,
  formatMinutes,
  DEFAULT_PEAK_WINDOWS,
  type AvailabilityConfig,
  type OpeningHoursRow,
  type DayOfWeek,
  type ServiceAvailability,
} from "../../src/server/menu/availability.ts";

import {
  isLocked,
  recordFailedAttempt,
  recordSuccessfulAttempt,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_DURATION_MINUTES,
} from "../../src/server/auth/lockout.ts";

import { canAccess } from "../../src/server/auth/session.ts";

import { hashPassword, verifyPassword } from "../../src/server/auth/password.ts";

import { generateTotpSecret, buildOtpAuthUri, verifyTotpCode } from "../../src/server/auth/totp.ts";

import {
  generateRecoveryCodes,
  hashRecoveryCodes,
  verifyRecoveryCode,
} from "../../src/server/auth/recovery-codes.ts";

import { slugify } from "../../src/lib/slug.ts";
import { combineAllergens } from "../../src/lib/allergens.ts";
import { parseOpenHours } from "../../src/lib/opening-hours.ts";

import { checkoutGate } from "../../src/server/orders/checkout-gate.ts";
import { randomOrderNumber } from "../../src/server/orders/order-number.ts";
import { orderStatusCopy } from "../../src/server/orders/status-copy.ts";
import { parseHHMM } from "../../src/lib/time.ts";
import { nextRunAfter } from "../../src/server/jobs/backoff.ts";
import { SignJWT } from "jose";
import { normalizePhone } from "../../src/lib/phone.ts";
import { formatUnit, validateDeliveryAddress } from "../../src/lib/delivery-address.ts";
import { readWoltConfig } from "../../src/server/delivery/config.ts";
import { createWoltRequest } from "../../src/server/delivery/wolt/client.ts";
import { createWoltProvider } from "../../src/server/delivery/wolt/provider.ts";
import { verifyWoltWebhook } from "../../src/server/delivery/wolt/webhook.ts";
import { DeliveryError } from "../../src/server/delivery/types.ts";
import { refundableCents, refundProblem, refundStateFromCharge } from "../../src/server/payments/refund-rules.ts";
import { parseDeliveryRules } from "../../src/server/pricing/delivery-rules.ts";
import { addDays, isDay, periodRange, quarterEnding, rangeInstants, vatQuarterEnd } from "../../src/lib/report-period.ts";
import {
  buildPerformance,
  buildStatement,
  refundByRate,
  saleByRate,
  type PaymentRecord,
} from "../../src/server/reports/calculate.ts";
import { statementCsv } from "../../src/server/reports/csv.ts";
import {
  alreadySent,
  createUnansweredAlerts,
  type AlertEmail,
  type AlertOrder,
} from "../../src/server/notifications/unanswered-alert.ts";

// ---------------------------------------------------------------- harness --
let passed = 0;
const failures: string[] = [];

// async-aware, but NOT declared `async` itself: an `async function` defers
// even a synchronous body's `passed++` into a microtask (an `await` yields
// even on a non-promise value), which would desync the counters from the
// synchronous `process.exit()` at the bottom of this file for the 60+
// existing sync callers that don't `await test(...)`. So a sync `fn` is run
// and counted entirely synchronously, exactly as before; only a genuinely
// async `fn` (the password-hashing round-trip below) returns a promise the
// caller must `await`.
// tsx runs this file as CJS (no top-level await), so an async test's
// promise is stashed here and awaited by the final report block instead of
// awaited at each call site.
const pending: Promise<void>[] = [];

function test(name: string, fn: () => void | Promise<void>): void {
  const record = (err?: unknown) => {
    if (err === undefined) passed++;
    else failures.push(`${name}\n      ${(err as Error).message.split("\n")[0]}`);
  };
  try {
    const result = fn();
    if (result && typeof (result as Promise<void>).then === "function") {
      pending.push((result as Promise<void>).then(() => record(), record));
      return;
    }
    record();
  } catch (err) {
    record(err);
  }
}

function section(title: string) {
  console.log(`\n  ${title}`);
  console.log(`  ${"-".repeat(title.length)}`);
}

// ------------------------------------------------------------------ money --
section("Money and VAT");

test("VAT is extracted from a VAT-inclusive menu price", () => {
  // €8.50 Beef Pho at 5%: 850 × 500 / 10500 = 40.48 → 40 cents
  assert.equal(vatFromGross(850, 500), 40);
  assert.equal(netFromGross(850, 500), 810);
});

test("VAT extraction round-trips within a cent", () => {
  for (const gross of [100, 250, 750, 850, 900, 1000, 1950]) {
    for (const rate of [500, 900, 1900]) {
      const net = netFromGross(gross, rate);
      assert.ok(
        Math.abs(grossFromNet(net, rate) - gross) <= 1,
        `€${gross / 100} at ${rate / 100}% did not round-trip`,
      );
    }
  }
});

test("beer VAT differs from food VAT", () => {
  assert.equal(vatFromGross(200, 1900), 32); // €2.00 beer at 19%
  assert.equal(vatFromGross(200, 900), 17); // €2.00 soft drink at 9%
  assert.equal(vatFromGross(200, 500), 10); // hypothetical at 5%
});

test("non-integer cents are rejected", () => {
  assert.throws(() => vatFromGross(8.5, 500), /integer/);
});

test("percentage discount never exceeds the amount", () => {
  assert.equal(percentageOf(1000, 1000), 100); // 10% of €10
  assert.equal(percentageOf(1000, 20000), 1000); // 200% clamps to the total
});

test("prices format and parse consistently", () => {
  assert.equal(formatCents(850), "€8.50");
  assert.equal(formatCents(250), "€2.50");
  assert.equal(formatCents(100), "€1.00");
  assert.equal(formatCents(-50), "-€0.50");
  assert.equal(parsePriceToCents("8.50"), 850);
  assert.equal(parsePriceToCents("8,50"), 850); // European comma
  assert.equal(parsePriceToCents("€9"), 900);
  assert.equal(parsePriceToCents("7.5"), 750);
  assert.throws(() => parsePriceToCents("8.5.0"));
  assert.throws(() => parsePriceToCents("8.505"));
});

// ------------------------------------------------------- Wolt cost model --
section("Wolt Drive cost model (from the signed Agreement)");

test("fee table matches the contract exactly", () => {
  const expect: Array<[number, number]> = [
    [0, 350], [500, 350], [1000, 350],
    [1001, 400], [2000, 400],
    [2001, 450], [3000, 450],
    [4000, 500], [5000, 550], [6000, 600],
    [7000, 650], [8000, 700], [9000, 750], [10000, 800],
  ];
  for (const [metres, cents] of expect) {
    const r = estimateWoltCost(metres);
    assert.ok(r.withinRange, `${metres}m should be in range`);
    assert.equal(r.costCents, cents, `${metres}m should cost ${cents}c`);
  }
});

test("each STARTED increment is charged in full", () => {
  // The contract's wording. 1,050m is charged as two increments, not 1.05.
  const a = estimateWoltCost(1000);
  const b = estimateWoltCost(1001);
  assert.ok(a.withinRange && b.withinRange);
  assert.equal(b.costCents - a.costCents, 50);
});

test("beyond 10km is refused", () => {
  const r = estimateWoltCost(10001);
  assert.equal(r.withinRange, false);
});

test("straight-line distance is plausible for Nicosia", () => {
  // Hat Gao (approx) to a point ~2km away.
  const d = straightLineMetres({ lat: 35.1676, lon: 33.3644 }, { lat: 35.1856, lon: 33.3644 });
  assert.ok(d > 1900 && d < 2100, `expected ~2000m, got ${d}`);
});

// ----------------------------------------------------- delivery fee rules --
section("Delivery pricing rules");

const RULES: DeliveryPricingRule[] = [
  { type: "DISTANCE_GUARD", priority: 10, maxWoltCostCents: 800 },
  { type: "FREE_ABOVE_THRESHOLD", priority: 20, thresholdCents: 2500 },
  { type: "CAPPED_PASS_THROUGH", priority: 30, capCents: 400 },
];

test("free delivery applies above the threshold", () => {
  const q = quoteDeliveryFee({ subtotalCents: 3000, woltCostCents: 450, rules: RULES });
  assert.ok(q.available);
  assert.equal(q.customerFeeCents, 0);
  assert.equal(q.subsidyCents, 450); // Hat Gao absorbs the lot
  assert.equal(q.appliedRule, "FREE_ABOVE_THRESHOLD");
});

test("below the threshold, the cap applies and Hat Gao absorbs the rest", () => {
  const q = quoteDeliveryFee({ subtotalCents: 1900, woltCostCents: 450, rules: RULES });
  assert.ok(q.available);
  assert.equal(q.customerFeeCents, 400);
  assert.equal(q.subsidyCents, 50);
  assert.equal(q.appliedRule, "CAPPED_PASS_THROUGH");
});

test("a cheap nearby delivery is passed through under the cap", () => {
  const q = quoteDeliveryFee({ subtotalCents: 1600, woltCostCents: 350, rules: RULES });
  assert.ok(q.available);
  assert.equal(q.customerFeeCents, 350);
  assert.equal(q.subsidyCents, 0);
});

test("the live rules: free from €35, else €2 up to 4 km and €3 beyond", () => {
  const live = parseDeliveryRules([
    { ruleType: "DISTANCE_GUARD", priority: 10, config: { maxWoltCostCents: 800 } },
    { ruleType: "FREE_ABOVE_THRESHOLD", priority: 20, config: { thresholdCents: 3500 } },
    { ruleType: "FLAT_FEE", priority: 30, config: { feeCents: 200, maxDistanceMetres: 4000 } },
    { ruleType: "FLAT_FEE", priority: 40, config: { feeCents: 300 } },
  ]);
  const fee = (distanceMetres: number, subtotalCents: number) => {
    const q = quoteDeliveryFee({ subtotalCents, woltCostCents: 700, distanceMetres, rules: live });
    return q.available ? q.customerFeeCents : null;
  };
  assert.deepEqual([500, 4000, 4001, 6000].map((m) => fee(m, 3499)), [200, 200, 300, 300]);
  assert.deepEqual([500, 6000].map((m) => fee(m, 3500)), [0, 0]);
});

test("offers advertise only what is on", () => {
  assert.deepEqual(offerLines({ pickupDiscountBps: 1000, freeDeliveryFromCents: 3500 }), [
    "Free delivery from €35",
    "10% off when you collect",
  ]);
  assert.deepEqual(offerLines({ pickupDiscountBps: 0, freeDeliveryFromCents: null }), []);
});

test("the cost guard refuses an uneconomic delivery", () => {
  const q = quoteDeliveryFee({ subtotalCents: 1600, woltCostCents: 850, rules: RULES });
  assert.equal(q.available, false);
  if (!q.available) assert.equal(q.reason, "EXCEEDS_COST_GUARD");
});

test("the guard fires even on a large order", () => {
  // A big basket must not buy its way past a structurally unprofitable trip.
  const q = quoteDeliveryFee({ subtotalCents: 9000, woltCostCents: 900, rules: RULES });
  assert.equal(q.available, false);
});

test("with no rules configured, the customer pays full cost (safe default)", () => {
  const q = quoteDeliveryFee({ subtotalCents: 2000, woltCostCents: 450, rules: [] });
  assert.ok(q.available);
  assert.equal(q.customerFeeCents, 450);
  assert.equal(q.subsidyCents, 0);
});

test("tiered pricing picks the right band", () => {
  const tiered: DeliveryPricingRule[] = [
    {
      type: "TIERED_BY_ORDER_VALUE",
      priority: 10,
      tiers: [
        { minSubtotalCents: 0, feeCents: 350 },
        { minSubtotalCents: 2000, feeCents: 200 },
        { minSubtotalCents: 3500, feeCents: 0 },
      ],
    },
  ];
  const at = (s: number) => {
    const q = quoteDeliveryFee({ subtotalCents: s, woltCostCents: 450, rules: tiered });
    assert.ok(q.available);
    return q.customerFeeCents;
  };
  assert.equal(at(1500), 350);
  assert.equal(at(2000), 200);
  assert.equal(at(3000), 200);
  assert.equal(at(3500), 0);
});

// ------------------------------------------------------------ order total --
section("Order pricing (server-authoritative)");

function makeProduct(over: Partial<PricedProduct> & { id: string }): PricedProduct {
  return {
    menuNumber: null,
    name: "Test",
    priceCents: 900,
    vatRateBps: 500,
    isAvailable: true,
    isActive: true,
    deliveryEligible: true,
    pickupEligible: true,
    containsAlcohol: false,
    ...over,
  };
}

const beefPho = makeProduct({ id: "p-025", menuNumber: 25, name: "Beef Pho", priceCents: 850 });
const coke = makeProduct({ id: "p-101", name: "Coca-Cola", priceCents: 200, vatRateBps: 900 });
const beer = makeProduct({
  id: "p-110", name: "Carlsberg Beer", priceCents: 200, vatRateBps: 1900,
  containsAlcohol: true, deliveryEligible: false,
});
const summerRolls = makeProduct({ id: "p-001", menuNumber: 1, name: "Summer Rolls", priceCents: 500 });

function ctx(over: Partial<PricingContext> = {}): PricingContext {
  return {
    fulfilmentType: "DELIVERY",
    products: new Map([
      [beefPho.id, beefPho], [coke.id, coke], [beer.id, beer], [summerRolls.id, summerRolls],
    ]),
    modifiers: new Map([
      ["mod-sr-chicken", { id: "mod-sr-chicken", groupId: "mg-sr", name: "Chicken", priceDeltaCents: 0, isAvailable: true }],
      ["mod-sr-duck", { id: "mod-sr-duck", groupId: "mg-sr", name: "Duck", priceDeltaCents: 100, isAvailable: true }],
      ["mod-beer-630", { id: "mod-beer-630", groupId: "mg-beer", name: "630ml", priceDeltaCents: 150, isAvailable: true }],
    ]),
    groups: new Map([
      ["mg-sr", { id: "mg-sr", name: "Choose your filling", minSelect: 1, maxSelect: 1, isRequired: true }],
      ["mg-beer", { id: "mg-beer", name: "Choose your size", minSelect: 1, maxSelect: 1, isRequired: true }],
    ]),
    productGroups: new Map([["p-001", ["mg-sr"]], ["p-110", ["mg-beer"]]]),
    minOrderCents: 1500,
    ...over,
  };
}

test("a realistic order prices correctly", () => {
  const r = priceOrder(
    [
      { productId: "p-025", quantity: 2, modifierIds: [] },
      { productId: "p-101", quantity: 1, modifierIds: [] },
    ],
    ctx(),
  );
  assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.errors));
  assert.equal(r.subtotalCents, 1900); // 2×850 + 200
  // Mixed VAT rates: 1700 @ 5% = 81, 200 @ 9% = 17
  assert.equal(r.vatTotalCents, 98);
  assert.equal(r.foodTotalCents, 1900);
});

test("BEER IS BLOCKED ON DELIVERY (Wolt Agreement §2.2-2.3)", () => {
  const r = priceOrder(
    [
      { productId: "p-025", quantity: 2, modifierIds: [] },
      { productId: "p-110", quantity: 1, modifierIds: ["mod-beer-630"] },
    ],
    ctx({ fulfilmentType: "DELIVERY" }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) {
    const e = r.errors.find((x) => x.code === "PRODUCT_NOT_ELIGIBLE_FOR_FULFILMENT");
    assert.ok(e, "expected an eligibility error");
    assert.match(e.message, /collection only/i);
  }
});

test("the same beer IS allowed on a pickup order", () => {
  const r = priceOrder(
    [
      { productId: "p-025", quantity: 2, modifierIds: [] },
      { productId: "p-110", quantity: 1, modifierIds: ["mod-beer-630"] },
    ],
    ctx({ fulfilmentType: "PICKUP" }),
  );
  assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.errors));
  assert.equal(r.subtotalCents, 1700 + 350); // beer €2.00 + €1.50 size delta
});

test("a required modifier group must be chosen", () => {
  const r = priceOrder([{ productId: "p-001", quantity: 4, modifierIds: [] }], ctx());
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.errors.some((e) => e.code === "MODIFIER_GROUP_REQUIRED"));
});

test("modifier price deltas are applied", () => {
  const r = priceOrder(
    [{ productId: "p-001", quantity: 4, modifierIds: ["mod-sr-duck"] }],
    ctx(),
  );
  assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.errors));
  assert.equal(r.subtotalCents, 4 * 600); // €5.00 + €1.00 duck
});

test("a modifier from another product is rejected", () => {
  const r = priceOrder(
    [{ productId: "p-001", quantity: 4, modifierIds: ["mod-beer-630"] }],
    ctx(),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.errors.some((e) => e.code === "MODIFIER_WRONG_PRODUCT"));
});

test("choosing two options where one is allowed is rejected", () => {
  const r = priceOrder(
    [{ productId: "p-001", quantity: 4, modifierIds: ["mod-sr-chicken", "mod-sr-duck"] }],
    ctx(),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.errors.some((e) => e.code === "MODIFIER_GROUP_TOO_MANY"));
});

test("an unavailable (86'd) item is rejected", () => {
  const soldOut = makeProduct({ id: "p-025", name: "Beef Pho", priceCents: 850, isAvailable: false });
  const r = priceOrder(
    [{ productId: "p-025", quantity: 2, modifierIds: [] }],
    ctx({ products: new Map([["p-025", soldOut]]) }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.errors.some((e) => e.code === "PRODUCT_UNAVAILABLE"));
});

test("the €15 delivery minimum is enforced", () => {
  const r = priceOrder([{ productId: "p-101", quantity: 2, modifierIds: [] }], ctx());
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.errors.some((e) => e.code === "BELOW_MINIMUM_ORDER"));
});

test("a coupon cannot be used to slip under the minimum", () => {
  // €16 basket, 50% off → €8 food total, which is below the €15 minimum.
  const r = priceOrder(
    [{ productId: "p-025", quantity: 2, modifierIds: [] }],
    ctx({ discount: { kind: "PERCENTAGE", bps: 5000 } }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.errors.some((e) => e.code === "BELOW_MINIMUM_ORDER"));
});

test("a percentage discount reduces VAT proportionally", () => {
  const full = priceOrder([{ productId: "p-025", quantity: 3, modifierIds: [] }], ctx());
  const disc = priceOrder(
    [{ productId: "p-025", quantity: 3, modifierIds: [] }],
    ctx({ discount: { kind: "PERCENTAGE", bps: 1000 } }),
  );
  assert.ok(full.ok && disc.ok);
  assert.equal(disc.discountCents, 255); // 10% of €25.50
  assert.ok(disc.vatTotalCents < full.vatTotalCents, "VAT should fall with the discount");
});

test("quantity must be sane", () => {
  for (const q of [0, -1, 1.5, 999]) {
    const r = priceOrder([{ productId: "p-025", quantity: q, modifierIds: [] }], ctx());
    assert.equal(r.ok, false, `quantity ${q} should be rejected`);
  }
});

test("an empty basket is rejected", () => {
  const r = priceOrder([], ctx());
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.errors[0]?.code, "EMPTY_CART");
});

test("an unknown product id is rejected (not silently priced at zero)", () => {
  const r = priceOrder([{ productId: "does-not-exist", quantity: 1, modifierIds: [] }], ctx());
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.errors[0]?.code, "PRODUCT_NOT_FOUND");
});

// ---------------------------------------------------------- state machine --
section("Order state machine");

test("the happy delivery path is legal end to end", () => {
  const path: OrderStatus[] = [
    "DRAFT", "PENDING_PAYMENT", "PLACED", "ACCEPTED", "PREPARING", "READY",
    "OUT_FOR_DELIVERY", "COMPLETED",
  ];
  for (let i = 0; i < path.length - 1; i++) {
    assert.ok(canTransition(path[i]!, path[i + 1]!), `${path[i]} → ${path[i + 1]}`);
  }
});

test("the happy pickup path is legal end to end", () => {
  const path: OrderStatus[] = [
    "DRAFT", "PENDING_PAYMENT", "PLACED", "ACCEPTED", "PREPARING", "READY",
    "AWAITING_PICKUP", "COMPLETED",
  ];
  for (let i = 0; i < path.length - 1; i++) {
    assert.ok(canTransition(path[i]!, path[i + 1]!), `${path[i]} → ${path[i + 1]}`);
  }
});

test("terminal states are truly terminal", () => {
  for (const s of ["COMPLETED", "REJECTED", "CANCELLED", "ABANDONED", "FAILED"] as OrderStatus[]) {
    assert.ok(isTerminal(s));
    assert.equal(ORDER_TRANSITIONS[s].length, 0, `${s} should have no exits`);
  }
});

test("an order cannot skip payment", () => {
  assert.equal(canTransition("DRAFT", "ACCEPTED"), false);
  assert.equal(canTransition("DRAFT", "PLACED"), false);
});

test("a completed order cannot be resurrected", () => {
  assert.equal(canTransition("COMPLETED", "PREPARING"), false);
  assert.equal(canTransition("REJECTED", "ACCEPTED"), false);
});

test("only a payment webhook can mark an order PLACED", () => {
  assert.throws(
    () => assertTransition("PENDING_PAYMENT", "PLACED", { fulfilmentType: "DELIVERY", actorType: "CUSTOMER" }),
    InvalidTransitionError,
  );
  assert.doesNotThrow(() =>
    assertTransition("PENDING_PAYMENT", "PLACED", { fulfilmentType: "DELIVERY", actorType: "STRIPE" }),
  );
});

test("only staff can accept or reject", () => {
  assert.throws(
    () => assertTransition("PLACED", "ACCEPTED", { fulfilmentType: "DELIVERY", actorType: "CUSTOMER" }),
    InvalidTransitionError,
  );
  assert.doesNotThrow(() =>
    assertTransition("PLACED", "ACCEPTED", { fulfilmentType: "DELIVERY", actorType: "STAFF" }),
  );
});

test("a pickup order cannot go out for delivery", () => {
  assert.throws(
    () => assertTransition("READY", "OUT_FOR_DELIVERY", { fulfilmentType: "PICKUP", actorType: "STAFF" }),
    /collection order cannot go out for delivery/,
  );
});

test("a delivery order cannot await collection", () => {
  assert.throws(
    () => assertTransition("READY", "AWAITING_PICKUP", { fulfilmentType: "DELIVERY", actorType: "STAFF" }),
    /cannot await collection/,
  );
});

test("statusAfterReady branches on fulfilment type", () => {
  assert.equal(statusAfterReady("DELIVERY"), "OUT_FOR_DELIVERY");
  assert.equal(statusAfterReady("PICKUP"), "AWAITING_PICKUP");
});

test("cancellation fee warning fires only when a Wolt delivery exists", () => {
  // €3.00 Cancellation Fee applies once Wolt has confirmed the order.
  assert.equal(cancellationIncursWoltFee("ACCEPTED", "DELIVERY", true), true);
  assert.equal(cancellationIncursWoltFee("ACCEPTED", "DELIVERY", false), false); // rejected before creation
  assert.equal(cancellationIncursWoltFee("ACCEPTED", "PICKUP", false), false);
  assert.equal(cancellationIncursWoltFee("COMPLETED", "DELIVERY", true), false);
});

// ------------------------------------------------------------ Wolt events --
section("Wolt webhook ordering guard");

test("normal event sequence advances the delivery", () => {
  const seq = [
    ["order.received", "CREATED"],
    ["order.pickup_started", "PICKUP_STARTED"],
    ["order.picked_up", "PICKED_UP"],
    ["order.dropoff_started", "DROPOFF_STARTED"],
    ["order.delivered", "DELIVERED"],
  ] as const;
  let status: any = "CREATION_PENDING";
  for (const [event, expected] of seq) {
    const r = applyWoltEvent({ currentStatus: status, eventType: event });
    assert.ok(r.advance, `${event} should advance from ${status}`);
    if (r.advance) {
      assert.equal(r.nextStatus, expected);
      status = r.nextStatus;
    }
  }
});

test("A LATE EVENT CANNOT DRAG A DELIVERED ORDER BACKWARDS", () => {
  // Wolt's docs warn events may arrive out of order. This is the guard.
  const r = applyWoltEvent({ currentStatus: "DELIVERED", eventType: "order.pickup_started" });
  assert.equal(r.advance, false);
  if (!r.advance) assert.equal(r.reason, "ALREADY_TERMINAL");
});

test("a stale mid-flight event is ignored", () => {
  const r = applyWoltEvent({ currentStatus: "DROPOFF_STARTED", eventType: "order.pickup_started" });
  assert.equal(r.advance, false);
  if (!r.advance) assert.equal(r.reason, "OUT_OF_ORDER");
});

test("informational events never change status", () => {
  for (const e of ["order.pickup_eta_updated", "order.dropoff_eta_updated", "order.pickup_arrival", "order.dropoff_arrival"]) {
    const r = applyWoltEvent({ currentStatus: "PICKED_UP", eventType: e });
    assert.equal(r.advance, false, `${e} should not advance status`);
    if (!r.advance) assert.equal(r.reason, "NOT_A_STATUS_EVENT");
  }
});

test("the same event delivered twice does not double-apply", () => {
  const first = applyWoltEvent({ currentStatus: "PICKED_UP", eventType: "order.delivered" });
  assert.ok(first.advance);
  const second = applyWoltEvent({ currentStatus: "DELIVERED", eventType: "order.delivered" });
  assert.equal(second.advance, false);
});

test("a rejection after creation is honoured", () => {
  const r = applyWoltEvent({ currentStatus: "CREATED", eventType: "order.rejected" });
  assert.ok(r.advance);
  if (r.advance) assert.equal(r.nextStatus, "REJECTED");
});

test("Wolt error codes map to the documented actions", () => {
  assert.equal(actionForWoltError("SHIPMENT_PROMISE_NOT_FOUND"), "REQUOTE_THEN_RETRY");
  assert.equal(actionForWoltError("DROPOFF_OUTSIDE_OF_DELIVERY_AREA"), "BLOCK_DELIVERY_ADDRESS");
  assert.equal(actionForWoltError("DUPLICATE_ORDER"), "TREAT_AS_SUCCESS");
  assert.equal(actionForWoltError("VENUE_CLOSED"), "DISABLE_DELIVERY_TEMPORARILY");
  assert.equal(actionForWoltError("SOMETHING_NEW"), "ALERT_STAFF"); // unknown → human
});

test("retry policy follows Wolt's documentation", () => {
  // "maximum 5 retries per request" — the 5th retry is allowed, the 6th is not.
  assert.equal(shouldRetryHttpStatus(500, 0).retry, true);
  assert.equal(shouldRetryHttpStatus(503, 4).retry, true, "5th retry still allowed");
  assert.equal(shouldRetryHttpStatus(503, WOLT_MAX_RETRIES).retry, false, "6th retry refused");

  // 4xx must never be retried — it will produce an identical response.
  assert.equal(shouldRetryHttpStatus(400, 0).retry, false);
  assert.equal(shouldRetryHttpStatus(422, 0).retry, false);
  assert.equal(shouldRetryHttpStatus(401, 0).retry, false);
  assert.equal(shouldRetryHttpStatus(404, 0).retry, false);

  // 429 is the documented exception: wait 5s-1min, then retry.
  const first429 = shouldRetryHttpStatus(429, 0);
  assert.equal(first429.retry, true);
  assert.ok(first429.delayMs >= 5_000 && first429.delayMs <= 60_000);

  // Backoff grows but stays bounded.
  assert.ok(shouldRetryHttpStatus(500, 3).delayMs > shouldRetryHttpStatus(500, 1).delayMs);
  assert.ok(shouldRetryHttpStatus(500, 4).delayMs <= 60_000);
});

// ------------------------------------------------------------ opening hours --
section("Opening hours (Asia/Nicosia)");

const HOURS: OpeningHoursRow[] = ([0, 1, 2, 3, 4, 5, 6] as DayOfWeek[]).map((d) => ({
  dayOfWeek: d, opensAt: 720, closesAt: 1350, isClosed: false,
}));

function availCfg(over: Partial<AvailabilityConfig> = {}): AvailabilityConfig {
  return {
    timezone: "Asia/Nicosia",
    hours: HOURS,
    deliveryEnabled: true,
    pickupEnabled: true,
    lastOrderBufferMinutes: 25,
    ...over,
  };
}

test("UTC instants convert to Nicosia local time", () => {
  // 2026-08-20 12:00 UTC = 15:00 in Nicosia (UTC+3 in summer)
  const m = toLocalMoment(new Date("2026-08-20T12:00:00Z"), "Asia/Nicosia");
  assert.equal(m.minutesSinceMidnight, 15 * 60);
  assert.equal(m.dateKey, "2026-08-20");
  assert.equal(m.dayOfWeek, 4); // Thursday
});

test("open during service", () => {
  const a = getAvailability(new Date("2026-08-20T16:00:00Z"), availCfg()); // 19:00 local
  assert.equal(a.isOpen, true);
  assert.equal(a.acceptingOrders, true);
  assert.equal(a.deliveryAvailable, true);
});

test("closed before opening", () => {
  const a = getAvailability(new Date("2026-08-20T06:00:00Z"), availCfg()); // 09:00 local
  assert.equal(a.acceptingOrders, false);
  assert.equal(a.reason, "BEFORE_OPENING");
});

test("closed after closing", () => {
  const a = getAvailability(new Date("2026-08-20T20:00:00Z"), availCfg()); // 23:00 local
  assert.equal(a.acceptingOrders, false);
  assert.equal(a.reason, "AFTER_CLOSING");
});

test("orders stop before the kitchen closes", () => {
  // 22:10 local — inside opening hours, but 25 min prep would run past 22:30.
  const a = getAvailability(new Date("2026-08-20T19:10:00Z"), availCfg());
  assert.equal(a.isOpen, true);
  assert.equal(a.acceptingOrders, false);
  assert.equal(a.reason, "TOO_CLOSE_TO_CLOSING");
  assert.equal(a.lastOrderAt, 1325); // 22:05
});

test("the delivery kill-switch works without closing pickup", () => {
  const a = getAvailability(new Date("2026-08-20T16:00:00Z"), availCfg({ deliveryEnabled: false }));
  assert.equal(a.acceptingOrders, true);
  assert.equal(a.deliveryAvailable, false);
  assert.equal(a.pickupAvailable, true);
});

test("a holiday closure overrides normal hours", () => {
  const a = getAvailability(
    new Date("2026-08-20T16:00:00Z"),
    availCfg({ exceptions: [{ date: "2026-08-20", isClosed: true, note: "Private event" }] }),
  );
  assert.equal(a.acceptingOrders, false);
  assert.equal(a.reason, "CLOSED_TODAY");
  assert.equal(a.note, "Private event");
});

test("an exception can also shorten a day rather than close it", () => {
  const a = getAvailability(
    new Date("2026-08-20T16:00:00Z"), // 19:00 local
    availCfg({ exceptions: [{ date: "2026-08-20", isClosed: false, closesAt: 1080 }] }), // closes 18:00
  );
  assert.equal(a.acceptingOrders, false);
  assert.equal(a.reason, "AFTER_CLOSING");
});

test("prep time rises during the dinner rush", () => {
  const cfg = {
    defaultPrepMinutes: 25, peakPrepMinutes: 35,
    peakWindows: DEFAULT_PEAK_WINDOWS, timezone: "Asia/Nicosia",
  };
  // 16:00 local — quiet
  assert.equal(suggestedPrepMinutes(new Date("2026-08-20T13:00:00Z"), cfg), 25);
  // 20:00 local — dinner rush
  assert.equal(suggestedPrepMinutes(new Date("2026-08-20T17:00:00Z"), cfg), 35);
  // 13:00 local — lunch rush
  assert.equal(suggestedPrepMinutes(new Date("2026-08-20T10:00:00Z"), cfg), 35);
});

test("winter time is handled (UTC+2, not +3)", () => {
  // January: Cyprus is UTC+2. 17:00 UTC = 19:00 local, still open.
  const a = getAvailability(new Date("2026-01-15T17:00:00Z"), availCfg());
  assert.equal(a.acceptingOrders, true);
  // If we had naively assumed +3 we would have computed 20:00 — also open,
  // so check a boundary that actually distinguishes them:
  const m = toLocalMoment(new Date("2026-01-15T17:00:00Z"), "Asia/Nicosia");
  assert.equal(m.minutesSinceMidnight, 19 * 60, "January must be UTC+2");
});

test("next local midnight — summer (UTC+3)", () => {
  const now = new Date("2026-08-20T19:00:00Z"); // 22:00 Nicosia local
  const next = nextLocalMidnightUtc(now, "Asia/Nicosia");
  assert.equal(next.toISOString(), "2026-08-20T21:00:00.000Z"); // 00:00 Aug 21 local
});

test("next local midnight — winter (UTC+2)", () => {
  const now = new Date("2026-01-15T17:00:00Z"); // 19:00 Nicosia local
  const next = nextLocalMidnightUtc(now, "Asia/Nicosia");
  assert.equal(next.toISOString(), "2026-01-15T22:00:00.000Z"); // 00:00 Jan 16 local
});

test("next local midnight rolls forward, not backward, right after midnight", () => {
  const now = new Date("2026-08-20T21:01:00Z"); // 00:01 Aug 21 local
  const next = nextLocalMidnightUtc(now, "Asia/Nicosia");
  assert.equal(next.toISOString(), "2026-08-21T21:00:00.000Z"); // 00:00 Aug 22, not Aug 21
});

// -------------------------------------------------------- lockout policy --
section("Staff login lockout policy");

test("no lock until the threshold is reached", () => {
  const now = new Date("2026-08-20T12:00:00Z");
  let state = { failedLoginCount: 0, lockedUntil: null as Date | null };
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
    state = recordFailedAttempt(state, now);
    assert.equal(state.failedLoginCount, i);
    assert.equal(state.lockedUntil, null, `attempt ${i} should not lock yet`);
    assert.equal(isLocked(now, state.lockedUntil), false);
  }
});

test("the threshold attempt locks the account for the configured duration", () => {
  const now = new Date("2026-08-20T12:00:00Z");
  let state = { failedLoginCount: 0, lockedUntil: null as Date | null };
  for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
    state = recordFailedAttempt(state, now);
  }
  assert.equal(state.failedLoginCount, MAX_FAILED_ATTEMPTS);
  assert.ok(state.lockedUntil, "should be locked at the threshold");
  assert.ok(isLocked(now, state.lockedUntil));
  assert.equal(
    state.lockedUntil!.getTime() - now.getTime(),
    LOCKOUT_DURATION_MINUTES * 60_000,
  );
});

test("isLocked releases once lockedUntil is in the past", () => {
  const lockedUntil = new Date("2026-08-20T12:00:00Z");
  assert.equal(isLocked(new Date("2026-08-20T11:59:59Z"), lockedUntil), true);
  assert.equal(isLocked(new Date("2026-08-20T12:00:01Z"), lockedUntil), false);
});

test("a correct password clears the streak, even mid-lockout", () => {
  const state = recordSuccessfulAttempt();
  assert.equal(state.failedLoginCount, 0);
  assert.equal(state.lockedUntil, null);
});

// ------------------------------------------------------ role-based access --
section("Role-based access control");

test("OWNER satisfies both role requirements", () => {
  assert.equal(canAccess("OWNER", "STAFF"), true);
  assert.equal(canAccess("OWNER", "OWNER"), true);
});

test("STAFF satisfies STAFF-level requirements but not OWNER-level ones", () => {
  assert.equal(canAccess("STAFF", "STAFF"), true);
  assert.equal(canAccess("STAFF", "OWNER"), false);
});

// ------------------------------------------------------- password hashing --
section("Password hashing (argon2id)");

test("a password round-trips through hash and verify", async () => {
  const hash = await hashPassword("correct horse battery staple");
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(hash, "correct horse battery staple"), true);
});

test("the wrong password is rejected", async () => {
  const hash = await hashPassword("correct horse battery staple");
  assert.equal(await verifyPassword(hash, "wrong password"), false);
});

// -------------------------------------------------------------------- TOTP --
section("TOTP (2FA)");

test("a secret round-trips: the code an authenticator app would generate verifies", async () => {
  const OTPAuth = await import("otpauth");
  const secret = generateTotpSecret();
  // Generate the "current code" exactly the way a real authenticator app
  // would, independently of verifyTotpCode, so this actually exercises the
  // wrapper against the real otpauth library rather than against itself.
  const totp = new OTPAuth.TOTP({
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  const code = totp.generate();
  assert.equal(verifyTotpCode(secret, code), true);
});

test("a wrong code is rejected", () => {
  const secret = generateTotpSecret();
  assert.equal(verifyTotpCode(secret, "000000"), false);
});

test("a code for a different secret is rejected", async () => {
  const OTPAuth = await import("otpauth");
  const secretA = generateTotpSecret();
  const secretB = generateTotpSecret();
  const codeForB = new OTPAuth.TOTP({
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretB),
  }).generate();
  assert.equal(verifyTotpCode(secretA, codeForB), false);
});

test("the otpauth:// URI carries the issuer and account label", () => {
  const secret = generateTotpSecret();
  const uri = buildOtpAuthUri(secret, "tan@hatgao.com.cy");
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /Hat%20Gao%20Admin/);
  assert.match(uri, /tan%40hatgao\.com\.cy/);
});

// ------------------------------------------------------------ recovery codes --
section("2FA recovery codes");

test("generates the requested count, formatted XXXXX-XXXXX", () => {
  const codes = generateRecoveryCodes(10);
  assert.equal(codes.length, 10);
  for (const code of codes) {
    assert.match(code, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}$/);
  }
});

test("codes are not obviously predictable duplicates of each other", () => {
  const codes = generateRecoveryCodes(10);
  assert.equal(new Set(codes).size, 10);
});

test("a generated code round-trips through hash and verify", async () => {
  const codes = generateRecoveryCodes(3);
  const hashes = await hashRecoveryCodes(codes);
  const match = await verifyRecoveryCode(hashes, codes[1]!);
  assert.equal(match, hashes[1]);
});

test("verification is case-insensitive and tolerates a missing dash", async () => {
  const codes = generateRecoveryCodes(1);
  const hashes = await hashRecoveryCodes(codes);
  const messy = codes[0]!.toLowerCase().replace("-", "");
  const match = await verifyRecoveryCode(hashes, messy);
  assert.equal(match, hashes[0]);
});

test("an unknown code matches nothing", async () => {
  const codes = generateRecoveryCodes(3);
  const hashes = await hashRecoveryCodes(codes);
  const match = await verifyRecoveryCode(hashes, "ZZZZZ-ZZZZZ");
  assert.equal(match, null);
});

test("a matched hash can be removed, making the code single-use", async () => {
  const codes = generateRecoveryCodes(3);
  let hashes = await hashRecoveryCodes(codes);
  const used = await verifyRecoveryCode(hashes, codes[0]!);
  assert.ok(used);
  hashes = hashes.filter((h) => h !== used);
  const secondAttempt = await verifyRecoveryCode(hashes, codes[0]!);
  assert.equal(secondAttempt, null, "a consumed code must not verify again");
  // The other two codes are untouched by removing the first one's hash.
  assert.ok(await verifyRecoveryCode(hashes, codes[1]!), "code[1] should still verify");
  assert.ok(await verifyRecoveryCode(hashes, codes[2]!), "code[2] should still verify");
});

// ------------------------------------------------------------------- slug --
section("Slug generation");

test("lowercases and hyphenates", () => {
  assert.equal(slugify("Summer Rolls (2 pcs)"), "summer-rolls-2-pcs");
});

test("strips accents down to their base letters", () => {
  assert.equal(slugify("Café Latté"), "cafe-latte");
});

test("trims and collapses repeated separators", () => {
  assert.equal(slugify("  Multiple   Spaces & Symbols!!!  "), "multiple-spaces-symbols");
});

test("never produces leading or trailing dashes", () => {
  assert.equal(slugify("--Weird--Name--"), "weird-name");
});

test("an already-clean slug round-trips unchanged", () => {
  assert.equal(slugify("beef-pho"), "beef-pho");
});

// --------------------------------------------------------- checkout gate --
section("Checkout availability gate");

const OPEN_AVAILABILITY: ServiceAvailability = {
  isOpen: true,
  acceptingOrders: true,
  deliveryAvailable: true,
  pickupAvailable: true,
};

const CLOSED_TODAY_AVAILABILITY: ServiceAvailability = {
  isOpen: false,
  acceptingOrders: false,
  deliveryAvailable: false,
  pickupAvailable: false,
  reason: "CLOSED_TODAY",
};

const OK_PRICING: PricingResult = {
  ok: true,
  lines: [],
  subtotalCents: 1000,
  discountCents: 0,
  vatTotalCents: 50,
  foodTotalCents: 1000,
  freeDeliveryFromDiscount: false,
};

const FAILED_PRICING: PricingResult = {
  ok: false,
  errors: [{ code: "BELOW_MINIMUM_ORDER", message: "Minimum order for pickup is €15.00." }],
};

test("open, pickup enabled, valid pricing passes", () => {
  const result = checkoutGate(OPEN_AVAILABILITY, true, OK_PRICING);
  assert.equal(result.ok, true);
});

test("closed today refuses with a closed-specific message", () => {
  const result = checkoutGate(CLOSED_TODAY_AVAILABILITY, true, OK_PRICING);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, "We're closed today.");
});

test("pickup disabled refuses even when open and priced fine", () => {
  const result = checkoutGate(OPEN_AVAILABILITY, false, OK_PRICING);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, "Collection isn't available right now.");
});

test("a pricing error surfaces once availability and pickup are both fine", () => {
  const result = checkoutGate(OPEN_AVAILABILITY, true, FAILED_PRICING);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, "Minimum order for pickup is €15.00.");
});

test("availability is checked before pricing", () => {
  const result = checkoutGate(CLOSED_TODAY_AVAILABILITY, true, FAILED_PRICING);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, "We're closed today.");
});

// ---------------------------------------------------------- order number --
section("Order number generation");

test("matches the HG-#### shape", () => {
  for (let i = 0; i < 20; i++) {
    assert.match(randomOrderNumber(), /^HG-\d{4}$/);
  }
});

test("has reasonable spread across many calls (sanity check, not a collision proof)", () => {
  const seen = new Set(Array.from({ length: 50 }, () => randomOrderNumber()));
  assert.ok(seen.size > 1, "expected some variety across 50 generated order numbers");
});

// ---------------------------------------------------------- status copy --
section("Order status copy");

const ALL_ORDER_STATUSES: OrderStatus[] = [
  "DRAFT",
  "PENDING_PAYMENT",
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "OUT_FOR_DELIVERY",
  "AWAITING_PICKUP",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
  "ABANDONED",
  "FAILED",
];

for (const status of ALL_ORDER_STATUSES) {
  test(`${status} has non-empty copy`, () => {
    assert.ok(orderStatusCopy(status).length > 0);
  });
}

test("PENDING_PAYMENT reads as reassuring, not an error", () => {
  assert.match(orderStatusCopy("PENDING_PAYMENT"), /confirming/i);
});

// ------------------------------------------------------------- HH:MM ------
section("parseHHMM / formatMinutes round-trip");

test("round-trips ordinary times", () => {
  for (const minutes of [0, 30, 720, 1350, 1439]) {
    assert.equal(parseHHMM(formatMinutes(minutes)), minutes);
  }
});

test("rejects malformed input", () => {
  assert.throws(() => parseHHMM("not-a-time"));
  assert.throws(() => parseHHMM("25:00"));
  assert.throws(() => parseHHMM("12:60"));
});

// -------------------------------------------------------- job queue backoff --
section("Job queue retry backoff");

test("backoff increases with each attempt", () => {
  const now = new Date("2026-01-01T12:00:00.000Z");
  assert.equal(nextRunAfter(1, 5, now)?.toISOString(), "2026-01-01T12:01:00.000Z");
  assert.equal(nextRunAfter(2, 5, now)?.toISOString(), "2026-01-01T12:05:00.000Z");
  assert.equal(nextRunAfter(3, 5, now)?.toISOString(), "2026-01-01T12:15:00.000Z");
  assert.equal(nextRunAfter(4, 5, now)?.toISOString(), "2026-01-01T13:00:00.000Z");
});

test("returns null once attempts reach maxAttempts — caller marks the job DEAD", () => {
  const now = new Date();
  assert.equal(nextRunAfter(5, 5, now), null);
  assert.equal(nextRunAfter(6, 5, now), null); // never called with attempts > maxAttempts, but must not retry forever if it were
});

// ----------------------------------------------------------------- delivery --
section("Delivery: inputs and configuration");

test("phone numbers become E.164", () => {
  assert.equal(normalizePhone("99 123456"), "+35799123456");
  assert.equal(normalizePhone("22-002235"), "+35722002235");
  assert.equal(normalizePhone("00357 99123456"), "+35799123456");
  assert.equal(normalizePhone("+44 7700 900123"), "+447700900123");
  for (const bad of ["12345", "abc", "+357123", "88123456"]) assert.equal(normalizePhone(bad), null, bad);
});

test("an address needs a house number and a 4-digit postcode", () => {
  const good = { street: "Ledras 10", city: "Nicosia", postcode: "10 11" };
  const result = validateDeliveryAddress(good);
  assert.ok(result.ok && result.address.postcode === "1011");
  assert.equal(validateDeliveryAddress({ ...good, street: "Ledras" }).ok, false);
  assert.equal(validateDeliveryAddress({ ...good, postcode: "" }).ok, false);
});

const woltEnv = {
  WOLT_API_BASE_URL: "https://daas-public-api.development.dev.woltapi.com",
  WOLT_MERCHANT_ID: "m",
  WOLT_VENUE_ID: "v",
  WOLT_API_TOKEN: "t",
  WOLT_WEBHOOK_CLIENT_SECRET: "s",
};

test("delivery stays off without a webhook secret", () => {
  assert.equal(readWoltConfig({ ...woltEnv, WOLT_WEBHOOK_CLIENT_SECRET: "" }), null);
  assert.ok(readWoltConfig({ ...woltEnv, STRIPE_SECRET_KEY: "sk_test_x" }));
});

test("live card payments are never paired with Wolt's test server", () => {
  assert.equal(readWoltConfig({ ...woltEnv, STRIPE_SECRET_KEY: "sk_live_x" }), null);
});

test("a malformed pricing rule is skipped, not applied", () => {
  const rules = parseDeliveryRules([
    { ruleType: "FLAT_FEE", priority: 1, config: { feeCents: "free" } },
    { ruleType: "FREE_ABOVE_THRESHOLD", priority: 2, config: { thresholdCents: 3000 } },
  ]);
  assert.deepEqual(rules, [{ type: "FREE_ABOVE_THRESHOLD", priority: 2, thresholdCents: 3000 }]);
});

section("Delivery: Wolt HTTP client");

const noSleep = async () => {};
function fakeFetch(responses: Array<Response | Error>) {
  let calls = 0;
  const impl = (async () => {
    const next = responses[Math.min(calls++, responses.length - 1)]!;
    if (next instanceof Error) throw next;
    return next.clone();
  }) as typeof fetch;
  return { impl, calls: () => calls };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const client = (impl: typeof fetch) =>
  createWoltRequest({ baseUrl: "https://wolt.invalid", token: "t", fetchImpl: impl, sleep: noSleep });
async function failure(promise: Promise<unknown>): Promise<DeliveryError> {
  try {
    await promise;
  } catch (error) {
    return error as DeliveryError;
  }
  throw new Error("expected a failure");
}

test("a 4xx is not retried and keeps Wolt's error code", async () => {
  const fetcher = fakeFetch([json(400, { error_code: "DROPOFF_OUTSIDE_OF_DELIVERY_AREA" })]);
  const error = await failure(client(fetcher.impl)("POST", "/x", {}));
  assert.equal(fetcher.calls(), 1);
  assert.equal(error.code, "DROPOFF_OUTSIDE_OF_DELIVERY_AREA");
  assert.equal(error.ambiguous, false);
});

test("a 5xx is retried, then succeeds", async () => {
  const fetcher = fakeFetch([json(500, {}), json(201, { ok: 1 })]);
  assert.deepEqual(await client(fetcher.impl)("POST", "/x", {}), { ok: 1 });
  assert.equal(fetcher.calls(), 2);
});

test("a timeout stays ambiguous even if a later attempt says no", async () => {
  const fetcher = fakeFetch([new Error("timeout"), json(400, { error_code: "X" })]);
  assert.equal((await failure(client(fetcher.impl)("POST", "/x", {}))).ambiguous, true);
});

test("a moved map pin is what Wolt is asked to deliver to", async () => {
  const sent: Record<string, unknown>[] = [];
  const at = { coordinates: { lat: 35.1, lon: 33.3 } };
  const provider = createWoltProvider(async (_method, _path, body) => {
    sent.push(body as Record<string, unknown>);
    return {
      id: "p1",
      valid_until: "2026-12-22T12:00:00Z",
      is_binding: true,
      price: { amount: 700, currency: "EUR" },
      delivery_distance_meters: 400,
      pickup: { location: at },
      dropoff: { location: { ...at, formatted_address: "Ledras 10" }, eta_minutes: 30 },
    };
  }, "venue");
  const request = { address: { street: "Ledras 10", city: "Nicosia", postcode: "1011" }, prepMinutes: 20, foodValueCents: 2000 };
  await provider.quote(request);
  await provider.quote({ ...request, location: { lat: 35.2, lon: 33.4 } });
  assert.equal("lat" in sent[0]!, false);
  assert.deepEqual([sent[1]!.lat, sent[1]!.lon], [35.2, 33.4]);
});

test("Wolt gets one parcel per order line, priced per item", async () => {
  let sent: { parcels?: unknown; order_number?: unknown } = {};
  const provider = createWoltProvider(async (_method, _path, body) => {
    sent = body as typeof sent;
    return { id: "d1", wolt_order_reference_id: "w1", tracking: { url: "u" }, price: { amount: 700, currency: "EUR" }, pickup: {}, dropoff: {} };
  }, "venue");
  await provider.create({
    quoteId: "q",
    dropoff: { lat: 35, lon: 33 },
    recipient: { name: "A", phone: "+35700000000" },
    parcels: [
      { description: "Summer Rolls, Chicken", quantity: 1, unitPriceCents: 500 },
      { description: "Chicken Rice, Fried rice", quantity: 3, unitPriceCents: 900 },
    ],
    support: { phone: "22002235" },
    reference: "order-id",
    orderNumber: "HG-7478",
  });
  assert.deepEqual(sent.parcels, [
    { count: 1, description: "Summer Rolls, Chicken", identifier: "HG-7478-1", price: { amount: 500, currency: "EUR" } },
    { count: 3, description: "Chicken Rice, Fried rice", identifier: "HG-7478-2", price: { amount: 900, currency: "EUR" } },
  ]);
  assert.equal(sent.order_number, "478");
});

test("flat and floor numbers are labelled for the courier", () => {
  assert.equal(formatUnit("9", "2"), "Flat 9, Floor 2");
  assert.equal(formatUnit("Apt 4", "ground floor"), "Apt 4, ground floor");
  assert.equal(formatUnit(" ", ""), "");
});

section("Delivery: webhooks");

const secret = "a-test-webhook-secret-that-is-long-enough";
const sign = (payload: Record<string, unknown>, key = secret) =>
  new SignJWT(payload).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(key));
const sample = {
  type: "order.picked_up",
  dispatched_at: "2026-12-22T10:00:00Z",
  details: { id: "e1", wolt_order_reference_id: "w1", merchant_order_reference_id: null },
};

test("a correctly signed event is read, with a stable id", async () => {
  const first = await verifyWoltWebhook(await sign(sample), secret);
  const again = await verifyWoltWebhook(await sign(sample), secret);
  assert.equal(first.orderReferenceId, "w1");
  assert.equal(first.eventId, again.eventId);
});

test("a forged event is refused", async () => {
  await assert.rejects(verifyWoltWebhook(await sign(sample, "not-our-secret-but-also-long-enough"), secret));
});

test("not_delivered ends the delivery, and nothing revives it", () => {
  const ended = applyWoltEvent({ currentStatus: "DROPOFF_STARTED", eventType: "order.not_delivered" });
  assert.ok(ended.advance && ended.nextStatus === "CANCELLED");
  assert.equal(applyWoltEvent({ currentStatus: "CANCELLED", eventType: "order.delivered" }).advance, false);
});

section("Refunds");

const paid = { status: "CAPTURED", amountCapturedCents: 2400, amountRefundedCents: 0 };

test("only money actually taken can be refunded", () => {
  assert.equal(refundableCents(paid), 2400);
  for (const status of ["AUTHORIZED", "VOIDED", "CAPTURE_FAILED", "REFUNDED"]) {
    assert.equal(refundableCents({ ...paid, status }), 0);
  }
});

test("a refund can't exceed what is left", () => {
  const part = { status: "PARTIALLY_REFUNDED", amountCapturedCents: 2400, amountRefundedCents: 1000 };
  assert.equal(refundProblem(part, 1400, 1000), null);
  assert.ok(refundProblem(part, 1401, 1000));
  assert.ok(refundProblem(part, 0, 1000));
});

test("a refund from an out-of-date page is stopped", () => {
  assert.ok(refundProblem({ ...paid, status: "PARTIALLY_REFUNDED", amountRefundedCents: 500 }, 500, 0));
});

test("Stripe's charge decides the refund state", () => {
  const charge = { captured: true, amount_captured: 2400, amount_refunded: 500 };
  assert.equal(refundStateFromCharge(charge)?.status, "PARTIALLY_REFUNDED");
  assert.equal(refundStateFromCharge({ ...charge, amount_refunded: 2400 })?.status, "REFUNDED");
  assert.equal(refundStateFromCharge({ ...charge, amount_refunded: 0 })?.status, "CAPTURED");
});

test("a released card hold is not recorded as a refund", () => {
  assert.equal(refundStateFromCharge({ captured: false, amount_captured: 0, amount_refunded: 2400 }), null);
});

test("a chosen option adds its allergens to the dish", () => {
  const dish = [{ allergen: "FISH", presence: "CONTAINS" }] as const;
  const fried = [{ allergen: "EGGS", presence: "CONTAINS" }] as const;
  assert.deepEqual(combineAllergens(dish, fried), { contains: ["Eggs", "Fish"], mayContain: [] });
});

test("contains beats may contain, whichever comes first", () => {
  const may = [{ allergen: "EGGS", presence: "MAY_CONTAIN" }] as const;
  const does = [{ allergen: "EGGS", presence: "CONTAINS" }] as const;
  assert.deepEqual(combineAllergens(may, does), { contains: ["Eggs"], mayContain: [] });
  assert.deepEqual(combineAllergens(does, may), { contains: ["Eggs"], mayContain: [] });
});

test("closing at 00:00 means midnight", () => {
  assert.deepEqual(parseOpenHours("12:00", "00:00"), { opensAt: 720, closesAt: 1440 });
});

test("bad opening hours give a message instead of crashing", () => {
  for (const [opens, closes] of [["", "22:00"], ["12:00", ""], ["22:00", "12:00"], ["12:00", "12:00"], ["25:00", "26:00"]]) {
    assert.ok("error" in parseOpenHours(opens!, closes!), `${opens}-${closes}`);
  }
});

const dropped = () => Object.assign(new Error("Server has closed the connection."), { code: "P1017" });

test("reads caught by one dropped connection share one reset, then succeed", async () => {
  let resets = 0;
  const retry = createDroppedRetry(async () => { resets += 1; });
  const read = () => retry(async () => {
    if (resets === 0) throw dropped();
    return "ok";
  });
  assert.deepEqual(await Promise.all([read(), read(), read()]), ["ok", "ok", "ok"]);
  assert.equal(resets, 1);
});

test("other database errors are not retried, and retries stop", async () => {
  let calls = 0;
  const retry = createDroppedRetry(async () => {});
  await assert.rejects(retry(async () => { calls += 1; throw new Error("unique constraint"); }));
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(retry(async () => { calls += 1; throw dropped(); }));
  assert.equal(calls, 3);
});

// ---------------------------------------------------------------- reports --
section("Reports");

const NICOSIA = "Asia/Nicosia";

/** A live, collected order: €10.00 of food at 5% and €2.00 of cola at 19%. */
function charged(overrides: Partial<PaymentRecord> = {}): PaymentRecord {
  return {
    orderId: "o1",
    orderNumber: "HG-0001",
    livemode: true,
    placedAt: new Date("2026-11-10T17:05:00Z"), // Tuesday 19:05 in Nicosia
    chargedAt: new Date("2026-11-10T17:10:00Z"),
    capturedCents: 1200,
    refundedCents: 0,
    deliveryFeeCents: 0,
    discountCents: 0,
    vatTotalCents: 80, // 48 on the food, 32 on the cola
    updatedAt: new Date("2026-11-10T17:10:00Z"),
    items: [
      { name: "Beef Pho", menuNumber: 25, quantity: 1, lineTotalCents: 1000, vatRateBps: 500 },
      { name: "Coca-Cola", menuNumber: null, quantity: 1, lineTotalCents: 200, vatRateBps: 1900 },
    ],
    refundTotals: [],
    ...overrides,
  };
}

const Q4 = rangeInstants(quarterEnding("2026-12"), NICOSIA);

test("periods are calendar days, Monday to Sunday and whole months", () => {
  assert.deepEqual(periodRange("today", "2026-12-26"), { from: "2026-12-26", to: "2026-12-26" });
  assert.deepEqual(periodRange("week", "2026-12-26"), { from: "2026-12-21", to: "2026-12-27" });
  assert.deepEqual(periodRange("month", "2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(periodRange("custom", "2026-12-26", { from: "2026-12-20", to: "2026-12-01" }), {
    from: "2026-12-01",
    to: "2026-12-20",
  });
  assert.equal(isDay("2026-02-31"), false);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("VAT quarters end in April, July, October and January", () => {
  const months = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`);
  assert.deepEqual(months.map(vatQuarterEnd), [
    "2027-01",
    "2027-04", "2027-04", "2027-04",
    "2027-07", "2027-07", "2027-07",
    "2027-10", "2027-10", "2027-10",
    "2028-01", "2028-01",
  ]);
  assert.deepEqual(quarterEnding(vatQuarterEnd("2026-12")), { from: "2026-11-01", to: "2027-01-31" });
});

test("a quarter can end in any month, including across a year end", () => {
  assert.deepEqual(quarterEnding("2027-02"), { from: "2026-12-01", to: "2027-02-28" });
  assert.deepEqual(quarterEnding("2026-12"), { from: "2026-10-01", to: "2026-12-31" });
});

test("periods start and end at Nicosia midnight, summer and winter", () => {
  const winter = rangeInstants({ from: "2026-12-26", to: "2026-12-26" }, NICOSIA);
  assert.equal(winter.start.toISOString(), "2026-12-25T22:00:00.000Z");
  assert.equal(winter.end.toISOString(), "2026-12-26T22:00:00.000Z");
  const summer = rangeInstants({ from: "2026-07-01", to: "2026-07-01" }, NICOSIA);
  assert.equal(summer.start.toISOString(), "2026-06-30T21:00:00.000Z");
});

test("a sale is split by the VAT rate saved on each line", () => {
  const sale = saleByRate(charged());
  assert.deepEqual(sale.rates, [
    { rateBps: 500, grossCents: 1000, vatCents: 48 },
    { rateBps: 1900, grossCents: 200, vatCents: 32 },
  ]);
  assert.deepEqual(sale.problems, []);
});

test("the delivery fee keeps the rate it was charged at, old or new", () => {
  for (const [rateBps, feeVat] of [[900, 33], [1900, 64]] as const) {
    const sale = saleByRate(charged({ deliveryFeeCents: 400, capturedCents: 1600, vatTotalCents: 80 + feeVat }));
    assert.deepEqual(sale.problems, []);
    assert.equal(sale.rates.find((r) => r.rateBps === rateBps)?.grossCents, rateBps === 900 ? 400 : 600);
  }
});

test("a discount is shared over the lines to the cent", () => {
  const sale = saleByRate(charged({ discountCents: 101, capturedCents: 1099, vatTotalCents: 73 }));
  assert.equal(sale.rates.reduce((s, r) => s + r.grossCents, 0), 1099);
});

test("figures that disagree with the order are flagged", () => {
  assert.equal(saleByRate(charged({ capturedCents: 1100 })).problems.length, 1);
  assert.equal(saleByRate(charged({ vatTotalCents: 79 })).problems.length, 1);
});

test("part refunds follow the sale's mix, and add up to exactly the sale", () => {
  const sale = saleByRate(charged()).rates;
  const half = refundByRate(sale, 600);
  assert.deepEqual(half.map((r) => r.grossCents), [500, 100]);
  for (const amount of [1, 7, 333, 1199]) {
    assert.equal(refundByRate(sale, amount).reduce((s, r) => s + r.grossCents, 0), amount);
  }
  assert.deepEqual(refundByRate(sale, 1200), sale);
});

test("practice payments are left out, and unmarked ones are reported", () => {
  const statement = buildStatement(
    [charged(), charged({ livemode: false }), charged({ livemode: null, orderNumber: "HG-0009" })],
    Q4,
  );
  assert.equal(statement.salesCount, 1);
  assert.equal(statement.totals.total.grossCents, 1200);
  assert.ok(statement.warnings[0]?.startsWith("HG-0009"));
});

test("the statement balances: net plus VAT is gross, and rates add to totals", () => {
  const statement = buildStatement([charged(), charged({ orderNumber: "HG-0002" })], Q4);
  assert.deepEqual(statement.totals.total, { grossCents: 2400, netCents: 2240, vatCents: 160 });
  assert.equal(statement.rates.reduce((s, r) => s + r.total.grossCents, 0), 2400);
  assert.equal(statement.entries.reduce((s, e) => s + e.grossCents, 0), 2400);
});

test("a refund counts in the quarter it was made, not the sale's", () => {
  const refunded = charged({
    chargedAt: new Date("2026-09-30T10:00:00Z"),
    refundedCents: 1200,
    refundTotals: [{ at: new Date("2026-10-02T10:00:00Z"), totalCents: 1200 }],
  });
  const q4 = buildStatement([refunded], Q4);
  assert.equal(q4.totals.sales.grossCents, 0);
  assert.deepEqual(q4.totals.total, { grossCents: -1200, netCents: -1120, vatCents: -80 });
  assert.equal(q4.refunds[0]?.earlierPeriod, true);

  const q3 = buildStatement([refunded], rangeInstants(quarterEnding("2026-09"), NICOSIA));
  assert.equal(q3.totals.total.grossCents, 1200);
  assert.equal(q3.refunds.length, 0);
});

test("two part refunds then the rest give back exactly the sale's VAT", () => {
  const at = (day: string) => new Date(`2026-11-${day}T10:00:00Z`);
  const statement = buildStatement(
    [
      charged({
        refundedCents: 1200,
        refundTotals: [
          { at: at("11"), totalCents: 100 },
          { at: at("12"), totalCents: 100 }, // a repeated sync changes nothing
          { at: at("13"), totalCents: 455 },
          { at: at("14"), totalCents: 1200 },
        ],
      }),
    ],
    Q4,
  );
  assert.deepEqual(statement.refunds.map((r) => r.amountCents), [100, 355, 745]);
  assert.deepEqual(statement.totals.total, { grossCents: 0, netCents: 0, vatCents: 0 });
});

test("a bounced refund is put back, and an undated one is flagged", () => {
  const bounced = buildStatement(
    [
      charged({
        refundTotals: [
          { at: new Date("2026-11-11T10:00:00Z"), totalCents: 300 },
          { at: new Date("2026-11-12T10:00:00Z"), totalCents: 0 },
        ],
      }),
    ],
    Q4,
  );
  assert.equal(bounced.totals.total.grossCents, 1200);
  const undated = buildStatement([charged({ refundedCents: 200 })], Q4);
  assert.equal(undated.totals.refunds.grossCents, 200);
  assert.equal(undated.warnings.length, 1);
});

test("performance counts orders, average, dishes and busy times", () => {
  const fullyRefunded = charged({
    orderNumber: "HG-0003",
    refundedCents: 1200,
    refundTotals: [{ at: new Date("2026-11-11T10:00:00Z"), totalCents: 1200 }],
  });
  const report = buildPerformance(
    [charged(), charged({ orderNumber: "HG-0002" }), fullyRefunded, charged({ livemode: false })],
    Q4,
    NICOSIA,
  );
  assert.equal(report.salesCents, 3600);
  assert.equal(report.refundsCents, 1200);
  assert.equal(report.netCents, 2400);
  assert.equal(report.orderCount, 2);
  assert.equal(report.averageCents, 1200);
  assert.deepEqual(report.bestSellers[0], { name: "Beef Pho", menuNumber: 25, quantity: 2, salesCents: 2000 });
  assert.equal(report.weekdays[1]?.orders, 2); // Tuesday
  assert.deepEqual(report.hours, [{ hour: 19, orders: 2, salesCents: 2400 }]);
});

test("performance and the statement agree on the same period", () => {
  const records = [charged(), charged({ refundedCents: 250, refundTotals: [{ at: new Date("2026-11-20T10:00:00Z"), totalCents: 250 }] })];
  const performance = buildPerformance(records, Q4, NICOSIA);
  const statement = buildStatement(records, Q4);
  assert.equal(performance.salesCents, statement.totals.sales.grossCents);
  assert.equal(performance.refundsCents, statement.totals.refunds.grossCents);
  assert.equal(performance.netCents, statement.totals.total.grossCents);
});

test("an empty period gives zeros, not errors", () => {
  const performance = buildPerformance([], Q4, NICOSIA);
  assert.equal(performance.averageCents, 0);
  assert.deepEqual(performance.hours, []);
  assert.deepEqual(buildStatement([], Q4).totals.total, { grossCents: 0, netCents: 0, vatCents: 0 });
});

test("the CSV carries the trader, the totals and negative refunds", () => {
  const range = quarterEnding("2026-12");
  const statement = buildStatement(
    [charged({ refundedCents: 1200, refundTotals: [{ at: new Date("2026-11-11T10:00:00Z"), totalCents: 1200 }] })],
    Q4,
  );
  const csv = statementCsv(statement, range, NICOSIA);
  assert.ok(csv.includes("VAT number,CY01344367V"));
  assert.ok(csv.includes("Total,12.00,11.20,0.80,12.00,11.20,0.80,0.00,0.00,0.00"));
  assert.ok(csv.includes("2026-11-11,12:00,refund,HG-0001,2026-11-10,5%,-10.00,-9.52,-0.48"));
});

// --------------------------------------------------------- unanswered alerts --
section("Unanswered order alerts");

/** A mail service and database that only remember what they were told. */
function alertWorld(options: { canCancel?: boolean; failSecond?: boolean; answeredWhileQueueing?: boolean } = {}) {
  const order: AlertOrder = {
    orderNumber: "HG-0001",
    totalCents: 2450,
    fulfilmentType: "PICKUP",
    itemCount: 3,
    waiting: true,
  };
  const queued: AlertEmail[] = [];
  const cancelled: string[] = [];
  const errors: string[] = [];
  const saved: string[] = [];
  const alerts = createUnansweredAlerts({
    mail: {
      canCancel: async () => options.canCancel ?? true,
      schedule: async (email) => {
        if (options.failSecond && queued.length === 1) throw new Error("mail is down");
        queued.push(email);
        if (options.answeredWhileQueueing) order.waiting = false;
        return `email-${queued.length}`;
      },
      cancel: async (id) => {
        cancelled.push(id);
      },
    },
    store: {
      order: async () => order,
      timeouts: async () => ({ first: 5, second: 10, timezone: "Asia/Nicosia" }),
      saveEmailIds: async (_orderId, ids) => void saved.push(...ids),
      emailIds: async () => saved,
    },
    ordersUrl: "https://example.test/admin/orders",
    now: () => new Date("2026-12-26T17:00:00Z"),
    onError: (message) => errors.push(message),
  });
  return { alerts, order, queued, cancelled, errors, saved };
}

test("the 5 and 10 minute emails are queued a minute early", async () => {
  const world = alertWorld();
  await world.alerts.schedule("o1");
  assert.deepEqual(
    world.queued.map((e) => e.sendAt.toISOString()),
    ["2026-12-26T17:04:00.000Z", "2026-12-26T17:09:00.000Z"],
  );
  assert.ok(world.queued[0]!.text.includes("HG-0001 (collection, 3 items, €24.50) came in at 19:00"));
  assert.ok(world.queued[1]!.subject.startsWith("URGENT"));
  assert.notEqual(world.queued[0]!.key, world.queued[1]!.key);
  assert.deepEqual(world.cancelled, []);
});

test("answering the order cancels both emails", async () => {
  const world = alertWorld();
  await world.alerts.schedule("o1");
  await world.alerts.cancel("o1");
  assert.deepEqual(world.cancelled, ["email-1", "email-2"]);
});

test("an order answered while the emails were queueing cancels them", async () => {
  const world = alertWorld({ answeredWhileQueueing: true });
  await world.alerts.schedule("o1");
  assert.deepEqual(world.cancelled, ["email-1", "email-2"]);
});

test("an order already answered queues nothing", async () => {
  const world = alertWorld();
  world.order.waiting = false;
  await world.alerts.schedule("o1");
  assert.equal(world.queued.length, 0);
});

test("a key that can't cancel queues nothing, and says so", async () => {
  const world = alertWorld({ canCancel: false });
  await world.alerts.schedule("o1");
  assert.equal(world.queued.length, 0);
  assert.equal(world.errors.length, 1);
});

test("a mail failure is logged, not thrown, and what was queued is remembered", async () => {
  const world = alertWorld({ failSecond: true });
  await world.alerts.schedule("o1");
  assert.deepEqual(world.saved, ["email-1"]);
  assert.equal(world.errors.length, 1);
});

test("cancelling an email that already went out is not an error", () => {
  assert.equal(alreadySent("Email is not scheduled"), true);
  assert.equal(alreadySent("This API key is restricted to only send emails"), false);
});

// --------------------------------------------------------- database waking up --
section("Waiting for a sleeping database");

test("the database is given 15 seconds to wake", () => {
  assert.equal(withConnectTimeout("postgresql://h/db?sslmode=require"), "postgresql://h/db?sslmode=require&connect_timeout=15");
  assert.equal(withConnectTimeout("postgresql://h/db"), "postgresql://h/db?connect_timeout=15");
});

test("a timeout already in the address is left alone", () => {
  assert.equal(withConnectTimeout("postgresql://h/db?connect_timeout=30"), "postgresql://h/db?connect_timeout=30");
  assert.equal(withConnectTimeout(undefined), undefined);
});

// ------------------------------------------------------------------ report --
Promise.all(pending).then(() => {
  console.log("\n" + "=".repeat(66));
  if (failures.length === 0) {
    console.log(`  ALL ${passed} TESTS PASSED`);
  } else {
    console.log(`  ${passed} passed, ${failures.length} FAILED\n`);
    for (const f of failures) console.log(`  ✗ ${f}`);
  }
  console.log("=".repeat(66) + "\n");

  process.exit(failures.length === 0 ? 0 : 1);
});
