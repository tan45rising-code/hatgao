/** Shown while delivery is off. Render only when `isDeliveryOffered` is false. */
export function DeliveryNotice() {
  return (
    <p role="status" className="bg-hg-ink px-4 py-3 text-center text-sm text-white">
      <strong className="font-semibold">Takeaway only for now.</strong> Delivery is coming soon.
    </p>
  );
}
