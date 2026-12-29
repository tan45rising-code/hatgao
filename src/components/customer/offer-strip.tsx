/** The current offers, above the menu. */
export function OfferStrip({ offers }: { offers: string[] }) {
  if (offers.length === 0) return null;
  return (
    <p className="bg-hg-red px-4 py-2.5 text-center text-sm font-semibold text-white">{offers.join(" · ")}</p>
  );
}
