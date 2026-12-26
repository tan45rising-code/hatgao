/** The VAT statement as a CSV file for the accountant. */

import { localDay, type DateRange } from "@/lib/report-period";
import type { Money, Statement } from "@/server/reports/calculate";

export const LEGAL_TRADER = { name: "Thi Yen Nguyen", kind: "sole trader", vatNumber: "CY01344367V" };

export const COVERAGE_NOTE =
  "Online orders placed through this website only. In-shop and Wolt marketplace sales are not included.";

/** 850 → "8.50". No currency sign, so a spreadsheet reads it as a number. */
function amount(cents: number): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export const rateLabel = (rateBps: number) => `${rateBps / 100}%`;

const cell = (value: string) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

export function statementCsv(statement: Statement, range: DateRange, timezone: string): string {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit" });
  const figures = (money: Money) => [amount(money.grossCents), amount(money.netCents), amount(money.vatCents)];

  const rows: string[][] = [
    ["VAT statement"],
    ["Trader", `${LEGAL_TRADER.name} (${LEGAL_TRADER.kind})`],
    ["VAT number", LEGAL_TRADER.vatNumber],
    ["From", range.from],
    ["To", range.to],
    ["Currency", "EUR"],
    ["Covers", COVERAGE_NOTE],
    ...statement.warnings.map((warning) => ["Check", warning]),
    [],
    [
      "VAT rate",
      "Sales gross",
      "Sales net",
      "Sales VAT",
      "Refunds gross",
      "Refunds net",
      "Refunds VAT",
      "Gross after refunds",
      "Net after refunds",
      "VAT after refunds",
    ],
    ...statement.rates.map((rate) => [
      rateLabel(rate.rateBps),
      ...figures(rate.sales),
      ...figures(rate.refunds),
      ...figures(rate.total),
    ]),
    ["Total", ...figures(statement.totals.sales), ...figures(statement.totals.refunds), ...figures(statement.totals.total)],
    [],
    ["Date", "Time", "Type", "Order", "Date of sale", "VAT rate", "Gross", "Net", "VAT"],
    ...statement.entries.map((entry) => [
      localDay(entry.at, timezone),
      time.format(entry.at),
      entry.type,
      entry.orderNumber,
      localDay(entry.soldAt, timezone),
      rateLabel(entry.rateBps),
      amount(entry.grossCents),
      amount(entry.grossCents - entry.vatCents),
      amount(entry.vatCents),
    ]),
  ];

  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
