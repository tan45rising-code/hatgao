import Link from "next/link";
import { formatCents } from "@/lib/money";
import { listPastOrders } from "@/server/orders/history";
import { getSettings } from "@/server/settings/get-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, List } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const [orders, settings] = await Promise.all([listPastOrders(q), getSettings()]);
  const when = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: settings.timezone,
  });

  return (
    <div className="max-w-3xl">
      <PageHeader title="Past orders" description="Open an order to see it or refund it." />
      <form className="mb-4 flex gap-2">
        <Input name="q" defaultValue={q} placeholder="Order number, name or phone" aria-label="Search orders" />
        <Button type="submit">Search</Button>
      </form>

      {orders.length === 0 ? (
        <Card className="text-center text-sm text-stone-500">No orders found.</Card>
      ) : (
        <List>
          {orders.map((order) => (
            <li key={order.id}>
              <Link href={`/admin/history/${order.id}`} className="flex justify-between gap-3 px-4 py-3 hover:bg-stone-50">
                <span className="min-w-0">
                  <span className="font-semibold">{order.orderNumber}</span>{" "}
                  <span className="text-stone-700">{order.customerName}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-stone-500">
                    {when.format(order.createdAt)}
                    <Badge variant={order.status === "COMPLETED" ? "success" : "neutral"}>
                      {order.status.replaceAll("_", " ").toLowerCase()}
                    </Badge>
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="font-semibold">{formatCents(order.totalCents)}</span>
                  {!!order.payment?.amountRefundedCents && (
                    <span className="block text-sm text-red-700">
                      refunded {formatCents(order.payment.amountRefundedCents)}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </List>
      )}
      {orders.length === 50 && <p className="mt-2 text-sm text-stone-500">Newest 50 shown. Search for older ones.</p>}
    </div>
  );
}
