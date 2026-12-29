import { getPublicMenu } from "@/server/menu/public-menu";
import { getMostOrderedProducts } from "@/server/menu/most-ordered";
import { isDeliveryOffered } from "@/server/delivery/availability";
import { getSettings } from "@/server/settings/get-settings";
import { MenuBrowser } from "@/components/customer/menu-browser";
import { OfferStrip } from "@/components/customer/offer-strip";
import { loadOfferLines } from "@/server/offers";
import { DeliveryNotice } from "@/components/customer/delivery-notice";

export default async function MenuPage() {
  const [categories, mostOrdered, settings] = await Promise.all([
    getPublicMenu(),
    getMostOrderedProducts(),
    getSettings(),
  ]);

  const offers = await loadOfferLines(settings);

  if (categories.length === 0) {
    return (
      <main className="flex min-h-[50vh] flex-col items-center justify-center px-6 text-center">
        <p className="text-hg-brown/70">
          The menu isn&apos;t available online right now — please check back shortly.
        </p>
      </main>
    );
  }

  return (
    <>
      {!isDeliveryOffered(settings) && <DeliveryNotice />}
      <OfferStrip offers={offers} />
      <MenuBrowser categories={categories} mostOrdered={mostOrdered} offers={offers} />
    </>
  );
}
