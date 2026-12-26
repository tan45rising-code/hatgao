import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const MAIN_SITE = [{ type: "host" as const, value: "(www\\.)?hatgaocy\\.com" }];
const ORDER_URL = "https://order.hatgaocy.com";

const nextConfig: NextConfig = {
  // Going back to a tab seen in the last 30 seconds is instant. Saving
  // anything clears this (revalidatePath), and the kitchen board refetches as
  // soon as it opens.
  experimental: { staleTimes: { dynamic: 30 } },
  // One deployment serves two addresses: hatgaocy.com is the restaurant's
  // website, order.hatgaocy.com is ordering and admin. These rules only
  // match the first, so they do nothing until that domain points here.
  async rewrites() {
    return { beforeFiles: [{ source: "/", has: MAIN_SITE, destination: "/home" }], afterFiles: [], fallback: [] };
  },
  async redirects() {
    return [
      // Addresses from the old WordPress site that people or Google still use.
      { source: "/about-us", has: MAIN_SITE, destination: "/#story", permanent: false },
      { source: "/contact", has: MAIN_SITE, destination: "/#visit", permanent: false },
      { source: "/menu", has: MAIN_SITE, destination: ORDER_URL, permanent: false },
      // Ordering and admin stay on one address, so carts and logins work.
      {
        source: "/:section(checkout|order|admin|terms|privacy)/:rest*",
        has: MAIN_SITE,
        destination: `${ORDER_URL}/:section/:rest*`,
        permanent: false,
      },
    ];
  },
  // Keep this file boring on purpose. Add config only when a real
  // requirement forces it (image domains, redirects, etc.) — see
  // docs/ARCHITECTURE.md for the reasoning behind minimal config.
  images: {
    remotePatterns: [
      // Populated once we choose the image/CDN host in Phase 1
      // (Cloudflare R2 or Vercel Blob).
    ],
  },
  // A `serverActions.bodySizeLimit` override briefly lived here to work
  // around product-photo uploads failing over ~1MB. It didn't actually
  // fix the problem — Vercel's Serverless Functions have their own
  // platform-level ~4.5MB request body cap that this setting cannot
  // raise, so real (multi-MB) phone photos still failed in production
  // even with a 10mb config value. The real fix moved the upload path
  // itself: the browser now uploads photos directly to Vercel Blob,
  // bypassing the Server Action's body limit entirely. See
  // src/server/menu/product-image.ts for the full explanation.
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Quiet by default: without org/project/authToken configured (true
  // until Tan creates a Sentry account), the plugin has nothing to
  // upload to and would otherwise print a warning on every build.
  silent: true,

  // Strips Sentry's own debug logging out of the client bundle.
  disableLogger: true,

  // The plugin generates source maps so it can upload them, which would
  // otherwise leave them sitting in the build output (and potentially
  // served to users) even when there's no auth token yet to upload them
  // anywhere. Delete them once the plugin's done either way.
  sourcemaps: { deleteSourcemapsAfterUpload: true },
});
