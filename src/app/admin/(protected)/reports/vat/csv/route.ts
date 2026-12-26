/** The CSV download for the VAT statement. Owner only. */

import { auth } from "@/auth";
import { isMonth, localDay, quarterEnding, rangeInstants, vatQuarterEnd } from "@/lib/report-period";
import { canAccess, needsTwoFactorSetup } from "@/server/auth/session";
import { buildStatement } from "@/server/reports/calculate";
import { statementCsv } from "@/server/reports/csv";
import { loadPaymentRecords } from "@/server/reports/load";
import { getSettings } from "@/server/settings/get-settings";

export async function GET(request: Request) {
  // The middleware already guards /admin; this file is money, so it checks too.
  const session = await auth();
  if (!session || !canAccess(session.user.role, "OWNER") || needsTwoFactorSetup(session.user)) {
    return new Response("Not allowed.", { status: 403 });
  }

  const { timezone } = await getSettings();
  const end = new URL(request.url).searchParams.get("end");
  const range = quarterEnding(vatQuarterEnd(isMonth(end) ? end : localDay(new Date(), timezone).slice(0, 7)));
  const window = rangeInstants(range, timezone);
  const statement = buildStatement(await loadPaymentRecords(window), window);

  // The leading mark makes Excel read the file as UTF-8.
  return new Response("﻿" + statementCsv(statement, range, timezone), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="vat-statement-${range.from}-to-${range.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
