"use client";

import { useActionState, useEffect, useState } from "react";
import { formatCents, parsePriceToCents } from "@/lib/money";
import { refundAction } from "@/app/admin/(protected)/history/actions";

const inputClass = "w-full rounded border border-neutral-300 px-3 py-2 text-base text-neutral-900";

export function RefundForm({
  orderId,
  customerName,
  availableCents,
  refundedCents,
}: {
  orderId: string;
  customerName: string;
  availableCents: number;
  refundedCents: number;
}) {
  const [state, action, pending] = useActionState(refundAction, {});
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  // Clear the boxes once a refund lands, so a second press can't repeat it.
  useEffect(() => {
    setAmount("");
    setReason("");
  }, [refundedCents]);

  function confirmFirst(event: React.FormEvent) {
    let cents: number;
    try {
      cents = parsePriceToCents(amount);
    } catch {
      return; // let the server explain
    }
    if (!window.confirm(`Refund ${formatCents(cents)} to ${customerName}? This can't be undone.`)) {
      event.preventDefault();
    }
  }

  return (
    <div className="space-y-3">
      {availableCents > 0 && (
        <form action={action} onSubmit={confirmFirst} className="space-y-3">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="expectedRefunded" value={refundedCents} />
          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-900">Amount to refund (€)</label>
            <input
              name="amount"
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => setAmount((availableCents / 100).toFixed(2))}
              className="mt-1 text-sm font-medium text-neutral-700 underline"
            >
              Refund everything left ({formatCents(availableCents)})
            </button>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-neutral-900">
              Reason (for your records, not shown to the customer)
            </label>
            <input
              name="reason"
              required
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={inputClass}
            />
          </div>
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
          >
            {pending ? "Refunding…" : "Refund"}
          </button>
        </form>
      )}
      {state.error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-800">{state.error}</p>}
      {state.ok && (
        <p className="rounded bg-green-50 px-3 py-2 text-sm text-green-800">
          Refund sent. The customer&apos;s bank can take 5 to 10 days to show it.
        </p>
      )}
    </div>
  );
}
