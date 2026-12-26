import Link from "next/link";
import { localDay, PERIODS, periodRange, rangeInstants, type PeriodKey } from "@/lib/report-period";
import { buildPerformance } from "@/server/reports/calculate";
import { loadPaymentRecords } from "@/server/reports/load";
import { getSettings } from "@/server/settings/get-settings";
import { PerformanceReport } from "@/components/admin/report-performance";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";

const LABELS: Record<PeriodKey, string> = { today: "Today", week: "This week", month: "This month", custom: "Custom" };

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const period = PERIODS.find((key) => key === params.period) ?? "today";
  const { timezone } = await getSettings();
  const range = periodRange(period, localDay(new Date(), timezone), params);
  const window = rangeInstants(range, timezone);
  const report = buildPerformance(await loadPaymentRecords(window), window, timezone);

  const dayText = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const describe = (day: string) => dayText.format(new Date(`${day}T00:00:00Z`));

  return (
    <div>
      <PageHeader
        title="Reports"
        description={range.from === range.to ? describe(range.from) : `${describe(range.from)} to ${describe(range.to)}`}
        action={
          <Link href="/admin/reports/vat" className={buttonVariants({ variant: "secondary" })}>
            VAT statement
          </Link>
        }
      />

      <nav aria-label="Period" className="mb-4 grid grid-cols-4 gap-1 rounded-xl bg-stone-100 p-1 sm:inline-grid">
        {PERIODS.map((key) => (
          <Link
            key={key}
            href={`/admin/reports?period=${key}`}
            aria-current={key === period ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg py-2 text-center text-sm font-medium sm:px-4 ${
              key === period ? "bg-white text-hg-red shadow-sm" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            {LABELS[key]}
          </Link>
        ))}
      </nav>

      {period === "custom" && (
        // Keyed so the boxes follow the address when you go back.
        <form key={`${range.from}/${range.to}`} className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:items-end">
          <input type="hidden" name="period" value="custom" />
          <div className="min-w-0">
            <Label htmlFor="from">From</Label>
            <Input id="from" name="from" type="date" defaultValue={range.from} required />
          </div>
          <div className="min-w-0">
            <Label htmlFor="to">To</Label>
            <Input id="to" name="to" type="date" defaultValue={range.to} required />
          </div>
          <Button type="submit" className="col-span-2">
            Show
          </Button>
        </form>
      )}

      <PerformanceReport report={report} />
    </div>
  );
}
