"use client";

/**
 * Single route, two-step wizard, no page navigation between steps — that
 * matters because Step 2's Stripe `<Elements>` provider needs to survive
 * across the transition, which a route change would tear down.
 *
 * Step "details" narrows the display-only `CartLine[]` down to
 * `CartLineInput[]` (product id, quantity, modifier ids, notes — no
 * prices, ever) before it crosses to the server. That's the one and only
 * point where cart data leaves the browser.
 *
 * The cart is deliberately NOT cleared when Step 1 succeeds (it used to
 * be — see git history) — "Edit details" on Step 2 needs it intact to
 * resubmit, and there's no other reliable moment to clear it: Stripe's
 * post-payment redirect is a full page navigation (not a client-side
 * transition this component could hook), so this component is simply
 * gone by the time payment actually succeeds. The cart is cleared instead
 * from the confirmation page itself, exactly when it detects that
 * redirect having genuinely just happened — see order-status-live.tsx's
 * neighbor, `clear-cart-on-payment-success.tsx`.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Elements } from "@stripe/react-stripe-js";
import { formatUnit } from "@/lib/delivery-address";
import { useCart } from "@/lib/cart/cart-context";
import { formatCents } from "@/lib/money";
import { stripePromise } from "@/lib/stripe-client";
import {
  startCheckoutAction,
  previewCartPricingAction,
  abandonCheckoutAction,
  quoteDeliveryAction,
  type DeliveryQuoteResult,
} from "@/app/(customer)/checkout/actions";
import type { CartLineInput } from "@/server/pricing/order-total";
import { CheckoutPaymentForm } from "./checkout-payment-form";
import { CheckoutWalletButtons } from "./checkout-wallet-buttons";
import type { Pin } from "./delivery-map";

const DeliveryMap = dynamic(() => import("./delivery-map"), {
  ssr: false,
  loading: () => <div className="h-72 w-full animate-pulse rounded-xl bg-hg-brown/5" />,
});

const inputClass =
  "w-full rounded-lg border border-hg-brown/20 px-3 py-2 text-base text-hg-ink placeholder:text-hg-brown/40 focus:border-hg-red focus:outline-none";

function toCartLineInputs(lines: ReturnType<typeof useCart>["cart"]["lines"]): CartLineInput[] {
  return lines.map((line) => ({
    productId: line.productId,
    quantity: line.quantity,
    modifierIds: line.modifiers.map((m) => m.modifierId),
    notes: line.notes || undefined,
  }));
}

export function CheckoutWizard({
  restaurantPhone,
  deliveryOffered,
  pickupOffered,
  pickupDiscountLabel,
}: {
  restaurantPhone: string;
  deliveryOffered: boolean;
  pickupOffered: boolean;
  /** "10% off", or null when there is no collection discount. */
  pickupDiscountLabel: string | null;
}) {
  const router = useRouter();
  const { cart } = useCart();
  const cartLines = useMemo(() => toCartLineInputs(cart.lines), [cart.lines]);

  const [step, setStep] = useState<"details" | "payment">("details");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [goingBack, setGoingBack] = useState(false);
  const [walletButtons, setWalletButtons] = useState({ applePay: false, googlePay: false });

  const [fulfilmentType, setFulfilmentType] = useState<"DELIVERY" | "PICKUP">(
    deliveryOffered ? "DELIVERY" : "PICKUP",
  );
  const isDelivery = fulfilmentType === "DELIVERY";
  const [address, setAddress] = useState({
    street: "",
    flat: "",
    floor: "",
    city: "Nicosia",
    postcode: "",
    instructions: "",
  });
  /** As the server and the courier get it: flat and floor in one labelled line. */
  const deliveryAddress = {
    street: address.street,
    unit: formatUnit(address.flat, address.floor),
    city: address.city,
    postcode: address.postcode,
    instructions: address.instructions,
  };
  const [quote, setQuote] = useState<Extract<DeliveryQuoteResult, { ok: true }> | null>(null);
  const [quoting, setQuoting] = useState(false);

  /** Where the courier will be sent: Wolt's reading of the address, or wherever the customer moved it. */
  const [pin, setPin] = useState<Pin | null>(null);
  /** Lets a slow answer for an old pin or address be ignored. */
  const quoteRequest = useRef(0);

  // A quote belongs to one basket, address and pin. A new address also means a new pin.
  useEffect(() => {
    quoteRequest.current++;
    setQuoting(false);
    setQuote(null);
  }, [cartLines, address.street, address.city, address.postcode]);
  useEffect(() => setPin(null), [address.street, address.city, address.postcode]);

  function addressField(key: keyof typeof address) {
    return {
      value: address[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        setAddress((a) => ({ ...a, [key]: e.target.value })),
    };
  }

  async function handleQuote(position: Pin | null = pin) {
    const request = ++quoteRequest.current;
    setQuoting(true);
    setError(null);
    try {
      const result = await quoteDeliveryAction(cartLines, deliveryAddress, position ?? undefined);
      if (request !== quoteRequest.current) return;
      if (result.ok) {
        setQuote(result);
        setPin({ lat: result.lat, lon: result.lon });
      } else setError(result.reason);
    } catch {
      if (request !== quoteRequest.current) return;
      setError("We couldn't get a delivery price. Please try again.");
    }
    setQuoting(false);
  }

  function handlePinMoved(position: Pin) {
    setPin(position);
    setQuote(null);
    void handleQuote(position);
  }

  const [preview, setPreview] = useState<{ subtotalCents: number; discountCents: number; totalCents: number } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [publicToken, setPublicToken] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (cartLines.length === 0) return;
    previewCartPricingAction(cartLines).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setPreview(result);
        setPreviewError(null);
      } else {
        setPreview(null);
        setPreviewError(result.errors[0] ?? "There's a problem with your order.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cartLines]);

  async function handleSubmitDetails(e: React.FormEvent) {
    e.preventDefault();
    // Enter in an address field submits the form; treat it as "check address".
    if (isDelivery && !quote) return handleQuote();
    setSubmitting(true);
    setError(null);

    const result = await startCheckoutAction({
      cartLines,
      fulfilment:
        isDelivery && quote
          ? { fulfilmentType: "DELIVERY", address: deliveryAddress, location: pin ?? undefined, expectedTotalCents: quote.totalCents }
          : { fulfilmentType: "PICKUP" },
      customer: { customerName: name, customerPhone: phone, customerEmail: email || undefined, notes: notes || undefined },
    });

    if (!result.ok) {
      setError(result.reason);
      setQuote(null); // the price may be why; make them see it again
      setSubmitting(false);
      return;
    }

    setClientSecret(result.clientSecret);
    setPublicToken(result.publicToken);
    setStep("payment");
    setSubmitting(false);
  }

  /** Step 2's "Edit details" — see the file-level doc comment on why an
   * Order + PaymentIntent already exist by this point and can't just be
   * silently left behind every time someone uses this. */
  async function handleEditDetails() {
    if (!publicToken) return;
    setGoingBack(true);

    const result = await abandonCheckoutAction(publicToken);
    if (result.alreadyPlaced) {
      // Rare race: the payment actually went through right as they
      // clicked back. Reopening an empty form would be confusing —
      // send them to the real status page instead.
      router.push(`/order/${publicToken}`);
      return;
    }

    setClientSecret(null);
    setPublicToken(null);
    setWalletButtons({ applePay: false, googlePay: false });
    setStep("details");
    setGoingBack(false);
  }

  if (cart.lines.length === 0 && step === "details") {
    return <p className="text-sm text-hg-brown/70">Your cart is empty. Add something from the menu first.</p>;
  }

  if (step === "payment" && clientSecret && publicToken) {
    return (
      <div>
        <button
          type="button"
          onClick={handleEditDetails}
          disabled={goingBack}
          className="mb-4 flex items-center gap-1 text-sm font-medium text-hg-brown hover:text-hg-ink disabled:opacity-50"
        >
          <ArrowLeft className="h-4 w-4" />
          {goingBack ? "Please wait…" : "Edit details"}
        </button>
        {/* target="_blank": Stripe Elements loses its mounted state if the
            customer navigates away and back, so these open in a new tab. */}
        <p className="mb-4 text-center text-xs text-hg-brown/60">
          By paying, you agree to our{" "}
          <Link className="underline" href="/terms" target="_blank">
            Terms
          </Link>{" "}
          and{" "}
          <Link className="underline" href="/privacy" target="_blank">
            Privacy Policy
          </Link>
          .
        </p>
        <Elements
          stripe={stripePromise}
          options={{ clientSecret, appearance: { variables: { borderRadius: "24px" } } }}
        >
          <CheckoutWalletButtons publicToken={publicToken} onAvailable={setWalletButtons} />
        </Elements>
        <Elements stripe={stripePromise} options={{ clientSecret }}>
          <CheckoutPaymentForm publicToken={publicToken} walletButtons={walletButtons} />
        </Elements>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmitDetails} className="space-y-4">
      <Link href="/" className="flex items-center gap-1 text-sm font-medium text-hg-brown hover:text-hg-ink">
        <ArrowLeft className="h-4 w-4" />
        Back to menu
      </Link>

      {deliveryOffered && (
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Delivery or collection">
          {/* Contract §2.9: Wolt is named, and listed first. */}
          {(["DELIVERY", "PICKUP"] as const).map((type) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={fulfilmentType === type}
              disabled={type === "PICKUP" && !pickupOffered}
              onClick={() => {
                setFulfilmentType(type);
                setError(null);
              }}
              className={`rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-40 ${
                fulfilmentType === type ? "border-hg-red bg-hg-red/5 text-hg-ink" : "border-hg-brown/20 text-hg-brown"
              }`}
            >
              {type === "DELIVERY" ? "Delivery by Wolt" : "Collection"}
              {type === "PICKUP" && pickupDiscountLabel && (
                <span className="block text-xs font-medium text-hg-red">{pickupDiscountLabel}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {previewError && !isDelivery && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{previewError}</p>
      )}

      <div>
        <label className="mb-1 block text-sm font-medium text-hg-ink">Name</label>
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required />
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-hg-ink">Phone</label>
        <input
          className={inputClass}
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
      </div>

      {isDelivery && (
        <p className="-mt-2 text-xs text-hg-brown/70">
          Please keep your phone on. The courier waits 5 minutes and will try to call you twice.
        </p>
      )}

      {isDelivery && (
        <>
          <div>
            <label className="mb-1 block text-sm font-medium text-hg-ink">Street and number</label>
            <input className={inputClass} autoComplete="address-line1" required {...addressField("street")} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-sm font-medium text-hg-ink">Flat number (optional)</label>
              <input className={inputClass} autoComplete="address-line2" {...addressField("flat")} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-hg-ink">Floor (optional)</label>
              <input className={inputClass} {...addressField("floor")} />
            </div>
          </div>
          <div className="grid grid-cols-[2fr_1fr] gap-2">
            <div>
              <label className="mb-1 block text-sm font-medium text-hg-ink">City</label>
              <input className={inputClass} autoComplete="address-level2" required {...addressField("city")} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-hg-ink">Postcode</label>
              <input
                className={inputClass}
                autoComplete="postal-code"
                inputMode="numeric"
                required
                {...addressField("postcode")}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-hg-ink">Building name, buzzer or courier note (optional)</label>
            <input className={inputClass} {...addressField("instructions")} />
          </div>
        </>
      )}

      <div>
        <label className="mb-1 block text-sm font-medium text-hg-ink">Email (optional)</label>
        <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-hg-ink">Notes for the kitchen (optional)</label>
        <textarea
          className={inputClass}
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {isDelivery && pin && (
        <div className="space-y-2">
          <p className="text-sm text-hg-ink">
            <strong>Drag the pin to your door</strong>, or tap the map.
          </p>
          <DeliveryMap start={pin} onMove={handlePinMoved} />
          <p className="text-sm text-hg-brown/70" aria-live="polite">
            {quote
              ? `Delivering to ${quote.address}, about ${quote.etaMinutes} minutes after we start.`
              : quoting
                ? "Checking the price for this spot…"
                : ""}
          </p>
        </div>
      )}

      <div className="space-y-1 border-t border-hg-brown/10 pt-4">
        {isDelivery && quote && (
          <>
            <div className="flex justify-between text-sm text-hg-brown/70">
              <span>Food</span>
              <span>{formatCents(quote.foodTotalCents)}</span>
            </div>
            <div className="flex justify-between text-sm text-hg-brown/70">
              <span>Delivery by Wolt</span>
              <span>{quote.deliveryFeeCents === 0 ? "Free" : formatCents(quote.deliveryFeeCents)}</span>
            </div>
          </>
        )}
        {!isDelivery && preview && preview.discountCents > 0 && (
          <>
            <div className="flex justify-between text-sm text-hg-brown/70">
              <span>Food</span>
              <span>{formatCents(preview.subtotalCents)}</span>
            </div>
            <div className="flex justify-between text-sm text-hg-brown/70">
              <span>Collection discount</span>
              <span>-{formatCents(preview.discountCents)}</span>
            </div>
          </>
        )}
        <div className="flex items-center justify-between">
          <span className="text-sm text-hg-brown/70">Total</span>
          <span className="text-lg font-semibold text-hg-ink">
            {isDelivery ? (quote ? formatCents(quote.totalCents) : "—") : preview ? formatCents(preview.totalCents) : "—"}
          </span>
        </div>
      </div>

      <button
        type="submit"
        disabled={submitting || quoting || (!isDelivery && (!!previewError || !preview || !pickupOffered))}
        className="w-full rounded-full bg-hg-red px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-hg-red/90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {submitting || quoting
          ? "Please wait…"
          : isDelivery && !quote
            ? "Check address and delivery price"
            : "Continue to payment"}
      </button>

      <p className="text-center text-xs text-hg-brown/50">Questions? Call us on {restaurantPhone}.</p>
    </form>
  );
}
