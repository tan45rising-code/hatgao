import { formatCents } from "@/lib/money";
import type { Money, Statement } from "@/server/reports/calculate";
import { COVERAGE_NOTE, LEGAL_TRADER, rateLabel } from "@/server/reports/csv";
import { cardStyles } from "@/components/ui/card";
import { cn } from "@/lib/utils";

function RateTable({ title, rows, total }: { title: string; rows: Array<[number, Money]>; total: Money }) {
  const cells = (money: Money) =>
    [money.netCents, money.vatCents, money.grossCents].map((cents, i) => (
      <td key={i} className="py-1.5 pl-2 text-right tabular-nums">
        {formatCents(cents)}
      </td>
    ));
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-1 font-semibold">{title}</h2>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-stone-300 text-stone-500">
            <th className="py-1 text-left font-medium">VAT rate</th>
            <th className="py-1 pl-2 text-right font-medium">Net</th>
            <th className="py-1 pl-2 text-right font-medium">VAT</th>
            <th className="py-1 pl-2 text-right font-medium">Gross</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([rateBps, money]) => (
            <tr key={rateBps} className="border-b border-stone-100">
              <td className="py-1.5">{rateLabel(rateBps)}</td>
              {cells(money)}
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="py-1.5">Total</td>
            {cells(total)}
          </tr>
        </tbody>
      </table>
    </section>
  );
}

export function VatStatement({
  statement,
  businessName,
  address,
  periodLabel,
  unfinished,
  generatedAt,
  formatDay,
}: {
  statement: Statement;
  businessName: string;
  address: string;
  periodLabel: string;
  unfinished: boolean;
  generatedAt: string;
  formatDay: (instant: Date) => string;
}) {
  const { rates, totals, refunds, warnings, salesCount } = statement;
  return (
    <div className={cn(cardStyles, "space-y-6 p-4 sm:p-6 print:border-0 print:p-0 print:shadow-none")}>
      <header className="text-sm">
        <h2 className="text-lg font-bold">{businessName} VAT statement</h2>
        <p>
          {LEGAL_TRADER.name}, {LEGAL_TRADER.kind} · VAT number {LEGAL_TRADER.vatNumber}
        </p>
        <p>{address}</p>
        <p className="mt-2 font-semibold">{periodLabel}</p>
        {unfinished && (
          <p className="text-amber-800">This period is not over yet. Figures are up to {generatedAt}.</p>
        )}
        <p className="mt-2 text-stone-600">{COVERAGE_NOTE}</p>
      </header>

      {warnings.length > 0 && (
        <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-semibold">Check these before sending this to your accountant:</p>
          <ul className="list-disc pl-5">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <RateTable
        title={`Sales (${salesCount} ${salesCount === 1 ? "order" : "orders"})`}
        rows={rates.map((r) => [r.rateBps, r.sales])}
        total={totals.sales}
      />
      <RateTable title="Refunds" rows={rates.map((r) => [r.rateBps, r.refunds])} total={totals.refunds} />
      <RateTable title="Sales after refunds" rows={rates.map((r) => [r.rateBps, r.total])} total={totals.total} />

      {refunds.length > 0 && (
        <section>
          <h2 className="mb-1 font-semibold">Each refund</h2>
          <ul className="divide-y divide-stone-100 text-sm">
            {refunds.map((refund, i) => (
              <li key={i} className="flex break-inside-avoid justify-between gap-3 py-1.5">
                <span className="min-w-0">
                  {formatDay(refund.at)} · {refund.orderNumber}
                  <span className="block text-stone-500">
                    Sold {formatDay(refund.soldAt)}
                    {refund.earlierPeriod && ", in an earlier period"}
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  {formatCents(refund.amountCents)}
                  <span className="block text-stone-500">VAT {formatCents(refund.vatCents)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="border-t border-stone-200 pt-3 text-xs text-stone-500">
        Prices include VAT. VAT is worked out on each order line at the rate saved with the order. A sale is dated when
        the card was charged and a refund when it was made. Part refunds are split across rates in proportion to the
        sale. Card test payments are not counted. Made {generatedAt}.
      </footer>
    </div>
  );
}
