import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { formatCents } from "@/lib/money";
import { getOrderForOwner } from "@/server/orders/history";
import { refundableCents } from "@/server/payments/refund-rules";
import { getSettings } from "@/server/settings/get-settings";
import { RefundForm } from "@/components/admin/refund-form";

const STILL_RUNNING = ["PLACED", "ACCEPTED", "PREPARING", "READY", "AWAITING_PICKUP", "OUT_FOR_DELIVERY"];

export default async function PastOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [order, settings] = await Promise.all([getOrderForOwner(id), getSettings()]);
  if (!order) notFound();

  const payment = order.payment;
  const when = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: settings.timezone,
  });
  const available = payment ? refundableCents(payment) : 0;

  return (
    <div className="max-w-xl space-y-4">
      <div>
        <PageHeader
          title={order.orderNumber}
          back={{ href: "/admin/history", label: "Past orders" }}
          description={`${when.format(order.createdAt)} · ${order.status.replaceAll("_", " ").toLowerCase()} · ${
            order.fulfilmentType === "DELIVERY" ? "delivery" : "collection"
          } · ${order.customerName} · ${order.customerPhone}`}
        />
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 text-sm shadow-sm sm:p-5">
        <ul className="space-y-1">
          {order.items.map((item) => (
            <li key={item.id} className="flex justify-between gap-3">
              <span>
                {item.quantity}× {item.nameSnapshot}
                {item.modifiers.length > 0 && (
                  <span className="text-stone-500"> ({item.modifiers.map((m) => m.nameSnapshot).join(", ")})</span>
                )}
              </span>
              <span>{formatCents(item.lineTotalCents)}</span>
            </li>
          ))}
          {order.customerDeliveryFeeCents > 0 && (
            <li className="flex justify-between">
              <span>Delivery</span>
              <span>{formatCents(order.customerDeliveryFeeCents)}</span>
            </li>
          )}
        </ul>
        <p className="mt-2 flex justify-between border-t border-stone-200 pt-2 font-semibold">
          <span>Total</span>
          <span>{formatCents(order.totalCents)}</span>
        </p>
      </div>

      <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="font-semibold text-stone-900">Payment</h2>
        <p className="text-sm text-stone-700">
          Charged {formatCents(payment?.amountCapturedCents ?? 0)}
          {!!payment?.amountRefundedCents && ` · refunded ${formatCents(payment.amountRefundedCents)}`}
        </p>

        {payment && payment.events.length > 0 && (
          <ul className="space-y-1 text-sm text-stone-600">
            {payment.events.map((event) => {
              const detail = event.raw as { amountCents?: number; reason?: string } | null;
              return (
                <li key={event.id}>
                  {when.format(event.createdAt)}: {formatCents(detail?.amountCents ?? 0)} — {detail?.reason}
                </li>
              );
            })}
          </ul>
        )}

        {available > 0 && STILL_RUNNING.includes(order.status) && (
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
            This order is still in progress. A refund gives the money back but does <strong>not</strong> cancel the order
            or its courier.
          </p>
        )}
        {available === 0 && !payment?.amountRefundedCents && (
          <p className="text-sm text-stone-500">Nothing was charged, so there&apos;s nothing to refund.</p>
        )}

        {payment && (
          <RefundForm
            orderId={order.id}
            customerName={order.customerName}
            availableCents={available}
            refundedCents={payment.amountRefundedCents}
          />
        )}
      </section>
    </div>
  );
}
