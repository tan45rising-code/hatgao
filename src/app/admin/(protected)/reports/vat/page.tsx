import { Download } from "lucide-react";
import { addMonths, isMonth, localDay, quarterEnding, rangeInstants, vatQuarterEnd } from "@/lib/report-period";
import { buildStatement } from "@/server/reports/calculate";
import { loadPaymentRecords } from "@/server/reports/load";
import { getSettings } from "@/server/settings/get-settings";
import { PrintButton } from "@/components/admin/print-button";
import { VatStatement } from "@/components/admin/report-statement";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";

export default async function VatStatementPage({ searchParams }: { searchParams: Promise<{ end?: string }> }) {
  const { end } = await searchParams;
  const settings = await getSettings();
  const { timezone } = settings;
  const now = new Date();
  const today = localDay(now, timezone);
  const currentQuarter = vatQuarterEnd(today.slice(0, 7));
  const endMonth = isMonth(end) ? vatQuarterEnd(end) : currentQuarter;
  const range = quarterEnding(endMonth);
  const window = rangeInstants(range, timezone);
  const statement = buildStatement(await loadPaymentRecords(window), window);

  const date = (month: "short" | "long", timeZone: string) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month, year: "numeric", timeZone });
  const describe = (day: string) => date("long", "UTC").format(new Date(`${day}T00:00:00Z`));
  const monthName = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  const quarterName = (month: string) =>
    `${monthName.format(new Date(`${addMonths(month, -2)}-01`))} to ${monthName.format(new Date(`${month}-01`))}`;
  // Two years of quarters, plus whatever an old link asks for.
  const months = Array.from({ length: 8 }, (_, i) => addMonths(currentQuarter, -3 * i));
  if (!months.includes(endMonth)) months.push(endMonth);

  return (
    <div className="max-w-3xl">
      <div className="print:hidden">
        <PageHeader
          title="VAT statement"
          back={{ href: "/admin/reports", label: "Reports" }}
          description="Pick the quarter your VAT return covers."
        />
        <form key={endMonth} className="mb-3 flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Label htmlFor="end">Quarter</Label>
            <Select id="end" name="end" defaultValue={endMonth}>
              {months.map((month) => (
                <option key={month} value={month}>
                  {quarterName(month)}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit">Show</Button>
        </form>
        <div className="mb-4 flex flex-wrap gap-2">
          <PrintButton />
          <a href={`/admin/reports/vat/csv?end=${endMonth}`} download className={buttonVariants({ variant: "secondary" })}>
            <Download className="h-4 w-4" />
            Download CSV
          </a>
        </div>
      </div>

      <VatStatement
        statement={statement}
        businessName={settings.restaurantName}
        address={`${settings.addressLine}, ${settings.city} ${settings.postcode}`}
        periodLabel={`${describe(range.from)} to ${describe(range.to)}`}
        unfinished={range.to >= today}
        generatedAt={new Intl.DateTimeFormat("en-GB", {
          day: "numeric",
          month: "long",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: timezone,
        }).format(now)}
        formatDay={(instant) => date("short", timezone).format(instant)}
      />
    </div>
  );
}
