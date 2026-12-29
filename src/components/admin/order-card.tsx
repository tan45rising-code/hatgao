"use client";

/**
 * One order on the kitchen board. Presentational — all state and Server
 * Action calls live in `kitchen-board.tsx`, which passes down the single
 * contextual action this card's status calls for.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { courierCode } from "@/lib/courier-code";
import { formatCents } from "@/lib/money";
import type { KitchenOrderSummary } from "@/server/orders/list-active";
import type { OrderStatus } from "@/server/orders/state-machine";

const STATUS_LABEL: Record<string, string> = {
  PLACED: "New",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  READY: "Ready",
  AWAITING_PICKUP: "Awaiting pickup",
  OUT_FOR_DELIVERY: "Out for delivery",
};

const STATUS_BADGE_VARIANT: Record<string, "warning" | "success" | "neutral"> = {
  PLACED: "warning",
  ACCEPTED: "neutral",
  PREPARING: "neutral",
  READY: "success",
  AWAITING_PICKUP: "success",
  OUT_FOR_DELIVERY: "success",
};

const COURIER_LABEL: Record<string, string> = {
  QUOTED: "Courier is booked when you accept",
  CREATION_PENDING: "Booking not confirmed",
  CREATION_FAILED: "Courier booking failed",
  CREATED: "Courier booked",
  PICKUP_STARTED: "Courier on the way here",
  PICKED_UP: "Courier has the food",
  DROPOFF_STARTED: "Courier heading to the customer",
  DELIVERED: "Delivered",
};

/** Wolt ended it without delivering. Someone has to phone the customer. */
const COURIER_DEAD = ["CANCELLED", "REJECTED", "CUSTOMER_NO_SHOW"];

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Nicosia",
});

export function OrderCard({
  order,
  busy,
  onAccept,
  onReject,
  onAdvance,
}: {
  order: KitchenOrderSummary;
  busy: boolean;
  onAccept: () => void;
  onReject: (reason: string) => void;
  onAdvance: (to: OrderStatus) => void;
}) {
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [reason, setReason] = useState("");

  const elapsedMinutes = Math.round((Date.now() - order.createdAt.getTime()) / 60_000);

  return (
    <div
      className={`rounded-2xl border bg-white p-4 shadow-sm ${
        order.status === "PLACED" ? "border-amber-400 ring-4 ring-amber-100" : "border-stone-200"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl font-bold">{order.orderNumber}</span>
            <Badge variant={STATUS_BADGE_VARIANT[order.status] ?? "neutral"}>
              {STATUS_LABEL[order.status] ?? order.status}
            </Badge>
          </div>
          <p className="text-sm text-stone-600">
            {order.customerName} · {order.customerPhone}
          </p>
        </div>
        <div className="text-right text-xs text-stone-500">
          <div>{elapsedMinutes <= 0 ? "just now" : `${elapsedMinutes} min ago`}</div>
          <div className="text-base font-bold text-stone-900">{formatCents(order.totalCents)}</div>
        </div>
      </div>

      <ul className="mt-3 space-y-1.5 border-t border-stone-100 pt-3 text-base">
        {order.items.map((item) => (
          <li key={item.id}>
            <span className="font-semibold">
              {item.quantity}× {item.menuNumber ? `#${item.menuNumber} ` : ""}
              {item.nameSnapshot}
            </span>
            {item.modifiers.length > 0 && (
              <span className="text-stone-500"> — {item.modifiers.map((m) => m.name).join(", ")}</span>
            )}
            {item.notes && (
              <div className="pl-4 text-xs italic text-stone-500">&ldquo;{item.notes}&rdquo;</div>
            )}
          </li>
        ))}
      </ul>

      {order.delivery && (
        <div
          className={`mt-2 rounded-xl px-3 py-2 text-xs ${
            COURIER_DEAD.includes(order.delivery.status) ? "bg-red-100 text-red-900" : "bg-sky-50 text-sky-900"
          }`}
        >
          <p className="text-base font-bold">Courier number: {courierCode(order.orderNumber)}</p>
          <p className="font-semibold">Delivery · {order.delivery.address}</p>
          <p>
            {COURIER_DEAD.includes(order.delivery.status)
              ? `COURIER CANCELLED${order.delivery.errorCode ? ` (${order.delivery.errorCode})` : ""}. Call the customer now.`
              : (COURIER_LABEL[order.delivery.status] ?? order.delivery.status)}
            {order.delivery.booked && order.delivery.pickupEta
              ? ` · pickup about ${timeFormat.format(order.delivery.pickupEta)}`
              : ""}
            {order.delivery.trackingUrl && (
              <>
                {" · "}
                <a className="underline" href={order.delivery.trackingUrl} target="_blank" rel="noreferrer">
                  Track
                </a>
              </>
            )}
          </p>
          {order.status === "PLACED" && order.delivery.booked && (
            <p className="font-semibold">
              A courier is already booked. Rejecting cancels it and Wolt may charge €3.00.
            </p>
          )}
          {order.delivery.isLarge && <p className="font-semibold">Large order: check it fits in one car.</p>}
        </div>
      )}

      {order.notes && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">Note: {order.notes}</p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {order.status === "PLACED" && !showRejectForm && (
          <>
            <Button variant="success" className="flex-1" onClick={onAccept} disabled={busy}>
              Accept
            </Button>
            <Button variant="destructive" onClick={() => setShowRejectForm(true)} disabled={busy}>
              Reject
            </Button>
          </>
        )}

        {order.status === "PLACED" && showRejectForm && (
          <div className="w-full space-y-2">
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason (shown in our records, not to the customer)"
              rows={2}
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="destructive"
                disabled={busy || reason.trim().length === 0}
                onClick={() => onReject(reason.trim())}
              >
                Confirm reject
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setShowRejectForm(false)} disabled={busy}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {order.status === "ACCEPTED" && (
          <Button className="w-full" onClick={() => onAdvance("PREPARING")} disabled={busy}>
            Start preparing
          </Button>
        )}
        {order.status === "PREPARING" && (
          <Button className="w-full" onClick={() => onAdvance("READY")} disabled={busy}>
            Mark ready
          </Button>
        )}
        {order.status === "READY" && order.fulfilmentType === "DELIVERY" && (
          <Button className="w-full" onClick={() => onAdvance("OUT_FOR_DELIVERY")} disabled={busy}>
            Handed to courier
          </Button>
        )}
        {order.status === "OUT_FOR_DELIVERY" && (
          <Button className="w-full" variant="secondary" onClick={() => onAdvance("COMPLETED")} disabled={busy}>
            Mark delivered
          </Button>
        )}
        {order.status === "READY" && order.fulfilmentType === "PICKUP" && (
          <Button className="w-full" onClick={() => onAdvance("AWAITING_PICKUP")} disabled={busy}>
            Ready for pickup
          </Button>
        )}
        {order.status === "AWAITING_PICKUP" && (
          <Button className="w-full" onClick={() => onAdvance("COMPLETED")} disabled={busy}>
            Mark collected
          </Button>
        )}
      </div>
    </div>
  );
}
