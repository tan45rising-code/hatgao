"use client";

import { useActionState, useEffect, useState } from "react";
import { formatCents, parsePriceToCents } from "@/lib/money";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { refundAction } from "@/app/admin/(protected)/history/actions";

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
            <Label htmlFor="amount">Amount to refund (€)</Label>
            <Input
              id="amount"
              name="amount"
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setAmount((availableCents / 100).toFixed(2))}
              className="mt-1 text-sm font-medium text-stone-700 underline"
            >
              Refund everything left ({formatCents(availableCents)})
            </button>
          </div>
          <div>
            <Label htmlFor="reason">Reason (for your records, not shown to the customer)</Label>
            <Input
              id="reason"
              name="reason"
              required
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Refunding…" : "Refund"}
          </Button>
        </form>
      )}
      {state.error && <Alert>{state.error}</Alert>}
      {state.ok && (
        <Alert variant="success">Refund sent. The customer&apos;s bank can take 5 to 10 days to show it.</Alert>
      )}
    </div>
  );
}
