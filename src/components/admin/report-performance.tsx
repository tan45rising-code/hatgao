import type { ReactNode } from "react";
import { formatCents } from "@/lib/money";
import type { Performance } from "@/server/reports/calculate";
import { Card } from "@/components/ui/card";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Figure({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <Card>
      <p className="text-sm text-stone-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
      {note && <p className="mt-1 text-xs text-stone-500">{note}</p>}
    </Card>
  );
}

/** Horizontal bars with every value written out, so nothing needs hovering. */
function Bars({ title, rows }: { title: string; rows: Array<{ label: string; orders: number; salesCents: number }> }) {
  const most = Math.max(1, ...rows.map((row) => row.orders));
  return (
    <Card>
      <h2 className="font-semibold">{title}</h2>
      <p className="mb-3 text-xs text-stone-500">Orders and sales, by when the order was placed</p>
      <ul className="space-y-1.5 text-sm">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center gap-2">
            <span className="w-11 shrink-0 text-stone-600">{row.label}</span>
            <span className="h-3 min-w-0 flex-1">
              <span
                className="block h-full rounded-r bg-hg-red"
                style={{ width: `${(row.orders / most) * 100}%` }}
              />
            </span>
            <span className="w-7 shrink-0 text-right font-semibold tabular-nums">{row.orders}</span>
            <span className="w-20 shrink-0 text-right tabular-nums text-stone-500">{formatCents(row.salesCents)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function PerformanceReport({ report }: { report: Performance }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure
          label="Sales after refunds"
          value={formatCents(report.netCents)}
          note={`${formatCents(report.salesCents)} charged`}
        />
        <Figure label="Orders" value={report.orderCount} />
        <Figure label="Average order" value={formatCents(report.averageCents)} />
        <Figure
          label="Refunds"
          value={formatCents(report.refundsCents)}
          note={`${report.refundCount} ${report.refundCount === 1 ? "refund" : "refunds"}`}
        />
      </div>

      {report.orderCount === 0 ? (
        <Card className="text-center text-sm text-stone-500">No paid orders in this period.</Card>
      ) : (
        <>
          <Card>
            <h2 className="font-semibold">Best sellers</h2>
            <ol className="mt-2 divide-y divide-stone-100 text-sm">
              {report.bestSellers.map((dish) => (
                <li key={dish.name} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0">
                    {dish.menuNumber !== null && <span className="text-stone-400">{dish.menuNumber}. </span>}
                    {dish.name}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    <span className="font-semibold">{dish.quantity} sold</span>
                    <span className="ml-3 inline-block w-20 text-right text-stone-500">
                      {formatCents(dish.salesCents)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Bars title="Busy days" rows={report.weekdays.map((d) => ({ ...d, label: DAYS[d.day] ?? "" }))} />
            <Bars
              title="Busy hours"
              rows={report.hours.map((h) => ({ ...h, label: `${String(h.hour).padStart(2, "0")}:00` }))}
            />
          </div>
        </>
      )}
    </div>
  );
}
