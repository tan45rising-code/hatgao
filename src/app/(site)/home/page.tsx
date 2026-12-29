/**
 * The restaurant's home page (hatgaocy.com). `next.config.ts` serves this
 * at "/" on that domain; on order.hatgaocy.com it is at /home.
 *
 * Dish names, prices, photos, closed days and the kitchen closing time come
 * from the database. The shop's own hours are `SHOP_HOURS` below: the admin
 * hours are when the kitchen takes online orders, which is a shorter window.
 */

import type { Metadata } from "next";
import Image from "next/image";
import { Alex_Brush, Be_Vietnam_Pro, Playfair_Display } from "next/font/google";
import { getAvailability, type OpeningHoursRow } from "@/server/menu/availability";
import { getPublicMenu } from "@/server/menu/public-menu";
import { isDeliveryOffered } from "@/server/delivery/availability";
import { loadOpeningHours, loadServiceExceptions } from "@/server/settings/get-opening-hours";
import { loadOfferLines } from "@/server/offers";
import { getSettings } from "@/server/settings/get-settings";
import { formatCents } from "@/lib/money";
import styles from "./home.module.css";

export const dynamic = "force-dynamic";

const SITE_URL = "https://hatgaocy.com";
const ORDER_URL = "https://order.hatgaocy.com";
const PHONE_HREF = "tel:+35722002235";
const PHONE_LABEL = "22 002235";
/** When the doors are open: 11:30 to 22:30, in minutes since midnight. */
const SHOP_HOURS = { opensAt: 11 * 60 + 30, closesAt: 22 * 60 + 30 };
/** Typed in from Google on 24 December 2026. It does not update itself. */
const GOOGLE_RATING = { score: "4.4", count: 157 };
/** The dishes shown on the page, in order. The first is the large one. */
const FEATURED_SLUGS = ["beef-pho", "summer-rolls", "spring-rolls", "beef-fried-noodles", "peking-duck"];

export const metadata: Metadata = {
  title: "Hat Gao – Vietnamese Restaurant in Nicosia",
  description: "Vietnamese home cooking in the heart of Nicosia. Phở, fresh rolls and wok classics. Order online.",
  alternates: { canonical: SITE_URL },
};

const body = Be_Vietnam_Pro({ subsets: ["latin", "vietnamese"], weight: ["400", "500", "600"], variable: "--font-body-site" });
const display = Playfair_Display({ subsets: ["latin", "vietnamese"], weight: ["500", "700"], style: ["normal", "italic"], variable: "--font-display-site" });
const script = Alex_Brush({ subsets: ["latin"], weight: "400", variable: "--font-script-site" });

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** One line when every day is the same, otherwise Monday to Sunday. */
function hoursLines(rows: OpeningHoursRow[]): string[] {
  const text = (row?: OpeningHoursRow) =>
    !row || row.isClosed ? "Closed" : `${clock(row.opensAt)} – ${clock(row.closesAt)}`;
  const week = [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, text: text(rows.find((r) => r.dayOfWeek === day)) }));
  if (week.every((d) => d.text === week[0]!.text)) return [`Every day ${week[0]!.text}`];
  return week.map((d) => `${DAYS[d.day]} ${d.text}`);
}

export default async function HomePage() {
  const [settings, hours, exceptions, categories] = await Promise.all([
    getSettings(),
    loadOpeningHours(),
    loadServiceExceptions(),
    getPublicMenu(),
  ]);

  const shopHours = hours.map((row) => ({ ...row, ...SHOP_HOURS }));
  const kitchenCloses = [...new Set(hours.filter((h) => !h.isClosed).map((h) => clock(h.closesAt)))];
  const kitchenLine = kitchenCloses.length === 1 ? `Kitchen closes ${kitchenCloses[0]}` : null;

  // Whether the doors are open, regardless of whether online ordering is on.
  const now = getAvailability(new Date(), {
    timezone: settings.timezone,
    hours: shopHours,
    exceptions,
    deliveryEnabled: true,
    pickupEnabled: true,
    lastOrderBufferMinutes: 0,
  });
  const openText = now.isOpen
    ? [`Open now, until ${clock(now.closesAt!)}`, kitchenLine?.toLowerCase()].filter(Boolean).join(" · ")
    : now.reason === "BEFORE_OPENING"
      ? `Closed now, opens at ${clock(now.opensAt!)}`
      : "Closed now";

  const products = categories.flatMap((c) => c.products);
  const featured = FEATURED_SLUGS.map((slug) => products.find((p) => p.slug === slug)).filter(
    (p) => p !== undefined,
  );
  const [first, ...rest] = featured;

  const delivers = isDeliveryOffered(settings);
  const offers = await loadOfferLines(settings);
  const orderLabel = delivers ? "Order takeaway or delivery" : "Order takeaway";
  const lines = [...hoursLines(shopHours), ...(kitchenLine ? [kitchenLine] : [])];
  const address = `${settings.addressLine}, ${settings.postcode} ${settings.city}`;

  // What Google reads for the restaurant's details.
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: "Hat Gao",
    url: SITE_URL,
    image: `${SITE_URL}/site/hero.jpg`,
    telephone: settings.phone,
    servesCuisine: "Vietnamese",
    menu: ORDER_URL,
    address: {
      "@type": "PostalAddress",
      streetAddress: settings.addressLine,
      addressLocality: settings.city,
      postalCode: settings.postcode,
      addressCountry: settings.country,
    },
    openingHoursSpecification: shopHours
      .filter((h) => !h.isClosed)
      .map((h) => ({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: DAYS[h.dayOfWeek],
        opens: clock(h.opensAt),
        closes: clock(h.closesAt),
      })),
  };

  return (
    <div className={`${body.variable} ${display.variable} ${script.variable} ${styles.page}`}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }}
      />

      <header className={`${styles.wrap} ${styles.header}`}>
        <Image src="/site/logo.png" alt="Hat Gao Vietnamese Restaurant" width={328} height={273} className={styles.logo} priority />
        <div className={styles.headerRight}>
          <nav className={styles.nav}>
            <a href="#menu">Menu</a>
            <a href="#story">Our story</a>
            <a href="#visit">Visit</a>
          </nav>
          <a href={ORDER_URL} className={`${styles.button} ${styles.solid}`}>Order online</a>
        </div>
      </header>

      <main>
        {!delivers && (
          <p role="status" className={styles.notice}>
            <strong>Takeaway only for now.</strong> Delivery is coming soon.
          </p>
        )}
        {offers.length > 0 && (
          <p className={styles.notice}>
            Order online: <strong>{offers.join(" · ")}</strong>
          </p>
        )}

        <section className={styles.hero}>
          <div className={styles.heroText}>
            <p className={styles.status}>
              <span className={now.isOpen ? styles.dotOpen : styles.dotClosed} />
              {openText}
            </p>
            <h1>Vietnamese home cooking in the heart of Nicosia</h1>
            <p className={styles.lead}>Slow-simmered phở, fresh rolls and wok classics, made the way we grew up eating them.</p>
            <div className={styles.actions}>
              <a href={ORDER_URL} className={`${styles.button} ${styles.light}`}>{orderLabel}</a>
              <a href={PHONE_HREF} className={`${styles.button} ${styles.outline}`}>Call {PHONE_LABEL}</a>
            </div>
            <p className={styles.rating}>
              <strong>{GOOGLE_RATING.score}</strong> out of 5 from {GOOGLE_RATING.count} Google reviews
            </p>
          </div>
          <div className={styles.heroPhoto}>
            <Image src="/site/hero.jpg" alt="Beef pho, summer rolls, spring rolls and rice on a table" fill priority sizes="(max-width: 880px) 100vw, 55vw" />
          </div>
        </section>

        {first && (
          <section id="menu" className={`${styles.wrap} ${styles.section}`}>
            <div className={styles.sectionHead}>
              <div>
                <p className={styles.script}>from our kitchen</p>
                <h2>Start with these</h2>
              </div>
              <a href={ORDER_URL} className={styles.seeAll}>See all {products.length} dishes and drinks</a>
            </div>
            <div className={styles.menu}>
              {[first, ...rest].map((dish, i) => (
                <article key={dish.id} className={i === 0 ? styles.feature : styles.dish}>
                  {dish.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- remote Vercel Blob URL
                    <img src={dish.imageUrl} alt={dish.imageAlt ?? dish.name} loading="lazy" />
                  ) : (
                    <div className={styles.noPhoto} />
                  )}
                  <div className={styles.dishText}>
                    <h3>{dish.name}</h3>
                    {dish.description && <p>{dish.description}</p>}
                    <span>{formatCents(dish.priceCents)}</span>
                  </div>
                </article>
              ))}
              <div className={styles.more}>
                <a href={ORDER_URL}>Full<br />menu</a>
                <p>{products.length} dishes and drinks</p>
              </div>
            </div>
          </section>
        )}

        <section id="story" className={styles.story}>
          <div className={`${styles.wrap} ${styles.storyInner}`}>
            <div className={styles.storyText}>
              <h2>Hạt gạo means “a grain of rice”</h2>
              <p>
                In Vietnamese culture, rice is more than a staple. It is what feeds families every day and forms the
                foundation of our cuisine. Our menu focuses on comforting broths, fragrant rice and time-honoured
                recipes from family kitchens across Vietnam.
              </p>
              <dl className={styles.words}>
                <div><dt>cơm</dt><dd>steamed rice</dd></div>
                <div><dt>bánh phở</dt><dd>rice noodles</dd></div>
                <div><dt>bánh tráng</dt><dd>rice paper</dd></div>
              </dl>
            </div>
            <div className={styles.wok}>
              <Image src="/site/wok.jpg" alt="Flames rising from a wok" fill sizes="(max-width: 880px) 100vw, 40vw" />
            </div>
          </div>
        </section>

        <section className={`${styles.wrap} ${styles.section}`}>
          <h2 className={styles.quotesTitle}>What our guests say</h2>
          <div className={styles.quotes}>
            <figure>
              <blockquote>“Every time when I visit capital it is not a question where to eat, it is if I can make time and visit Hat Gao.”</blockquote>
              <figcaption>Vasilii Skomorokhov</figcaption>
            </figure>
            <figure>
              <blockquote>“The beef garlic pho soup and the bao buns were delicious! Every sip of the pho soup was a pleasure.”</blockquote>
              <figcaption>Mikaella Economou</figcaption>
            </figure>
            <figure>
              <blockquote>“This hidden gem in Nicosia exceeded all expectations!”</blockquote>
              <figcaption>George L</figcaption>
            </figure>
          </div>
        </section>

        <section id="visit" className={styles.visit}>
          <div className={`${styles.wrap} ${styles.visitInner}`}>
            <div className={styles.details}>
              <h2>Come and eat</h2>
              <div>
                <strong>Address</strong>
                <p>{address}</p>
              </div>
              <div>
                <strong>Opening hours</strong>
                {lines.map((line) => <p key={line}>{line}</p>)}
              </div>
              <div>
                <strong>Phone and email</strong>
                <a href={PHONE_HREF}>{PHONE_LABEL}</a>
                <a href={`mailto:${settings.email}`}>{settings.email}</a>
              </div>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`Hat Gao ${address}`)}`}
                className={`${styles.button} ${styles.solid} ${styles.directions}`}
              >
                Get directions
              </a>
            </div>
            <div className={styles.team}>
              <Image src="/site/team.webp" alt="Four people in black Hat Gao aprons" width={1672} height={941} sizes="(max-width: 880px) 100vw, 55vw" />
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={`${styles.wrap} ${styles.footerInner}`}>
          <p className={styles.wordmark}>Hat Gao</p>
          <div>
            <a href="https://www.facebook.com/hatgao2021/">Facebook</a>
            <a href="https://www.instagram.com/hatgaonicosia/">Instagram</a>
            <a href={`${ORDER_URL}/terms`}>Terms</a>
            <a href={`${ORDER_URL}/privacy`}>Privacy</a>
          </div>
          <small>© {new Date().getFullYear()} Hat Gao, Nicosia</small>
        </div>
      </footer>
    </div>
  );
}
