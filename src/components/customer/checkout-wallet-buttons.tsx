"use client";

import { useState } from "react";
import { ExpressCheckoutElement, useElements, useStripe } from "@stripe/react-stripe-js";

/**
 * Apple Pay and Google Pay buttons above the card form.
 *
 * "always" shows both wherever the browser supports them, even when the
 * wallet isn't set up yet; left to itself Stripe shows only the device's
 * own. Android can't do Apple Pay.
 *
 * Needs its own <Elements>, apart from the card form's, so that paying by
 * wallet never looks at the half-typed card fields.
 */
export function CheckoutWalletButtons({
  publicToken,
  onAvailable,
}: {
  publicToken: string;
  /** Which wallets actually got a button, so the card form can drop those. */
  onAvailable: (shown: { applePay: boolean; googlePay: boolean }) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [available, setAvailable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    if (!stripe || !elements) return;
    setError(null);

    const { error: submitError } = await elements.submit();
    if (submitError) {
      setError(submitError.message ?? "Payment failed. Please try again.");
      return;
    }

    const { error: confirmError } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}/order/${publicToken}` },
    });
    // Only reached on failure: success leaves for return_url.
    if (confirmError) setError(confirmError.message ?? "Payment failed. Please try again.");
  }

  return (
    <div className="space-y-3">
      <ExpressCheckoutElement
        options={{
          paymentMethods: {
            applePay: "always",
            googlePay: "always",
            link: "never",
            paypal: "never",
            amazonPay: "never",
          },
          layout: { maxColumns: 1, maxRows: 0, overflow: "never" },
          buttonHeight: 48,
        }}
        onReady={({ availablePaymentMethods }) => {
          const shown = {
            applePay: Boolean(availablePaymentMethods?.applePay),
            googlePay: Boolean(availablePaymentMethods?.googlePay),
          };
          setAvailable(shown.applePay || shown.googlePay);
          onAvailable(shown);
        }}
        onConfirm={handleConfirm}
      />
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {available && (
        <div className="mb-4 flex items-center gap-3 text-xs text-hg-brown/60">
          <span className="h-px flex-1 bg-hg-brown/20" />
          or pay by card
          <span className="h-px flex-1 bg-hg-brown/20" />
        </div>
      )}
    </div>
  );
}
