import Link from "next/link";
import { formatCents } from "@/lib/money";
import { listPastOrders } from "@/server/orders/history";
import { getSettings } from "@/server/settings/get-settings";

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
    <div className="max-w-2xl">
      <h1 className="mb-4 text-lg font-semibold text-neutral-900">Past orders</h1>
      <form className="mb-4 flex gap-2">
        <input
          name="q"
          defaultValue={q}
          placeholder="Order number, name or phone"
          className="w-full rounded border border-neutral-300 px-3 py-2 text-base text-neutral-900"
        />
        <button type="submit" className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
          Search
        </button>
      </form>

      {orders.length === 0 ? (
        <p className="text-sm text-neutral-500">No orders found.</p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white">
          {orders.map((order) => (
            <li key={order.id}>
              <Link href={`/admin/history/${order.id}`} className="flex justify-between gap-3 px-4 py-3 hover:bg-neutral-50">
                <span>
                  <span className="font-semibold text-neutral-900">{order.orderNumber}</span>{" "}
                  <span className="text-neutral-700">{order.customerName}</span>
                  <span className="block text-sm text-neutral-500">
                    {when.format(order.createdAt)} · {order.status.replaceAll("_", " ").toLowerCase()}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="font-medium text-neutral-900">{formatCents(order.totalCents)}</span>
                  {!!order.payment?.amountRefundedCents && (
                    <span className="block text-sm text-red-700">
                      refunded {formatCents(order.payment.amountRefundedCents)}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {orders.length === 50 && <p className="mt-2 text-sm text-neutral-500">Newest 50 shown. Search for older ones.</p>}
    </div>
  );
}
