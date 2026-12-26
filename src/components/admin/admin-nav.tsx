"use client";

/**
 * Admin navigation: a sidebar on large screens, a bottom tab bar on phones and
 * upright tablets. STAFF (a kitchen-tablet login) only get Orders and Products;
 * the rest is OWNER territory, enforced by middleware.ts.
 */

import type { MouseEvent, ReactNode } from "react";
import { useEffect, useState } from "react";
import type { StaffRole } from "@prisma/client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChartColumn,
  ClipboardList,
  Clock,
  History,
  LayoutGrid,
  ListChecks,
  MoreHorizontal,
  Settings,
  UtensilsCrossed,
} from "lucide-react";
import { useNavPending } from "./nav-pending";
import { cn } from "@/lib/utils";

const ORDERS = { href: "/admin/orders", label: "Orders", icon: ClipboardList };
const PRODUCTS = { href: "/admin/menu/products", label: "Products", icon: UtensilsCrossed };
const HISTORY = { href: "/admin/history", label: "Past orders", icon: History };

const OWNER_LINKS = [
  ORDERS,
  HISTORY,
  { href: "/admin/reports", label: "Reports", icon: ChartColumn },
  PRODUCTS,
  { href: "/admin/menu", label: "Categories", icon: LayoutGrid },
  { href: "/admin/menu/modifier-groups", label: "Modifier groups", icon: ListChecks },
  { href: "/admin/hours", label: "Hours", icon: Clock },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];

const isActive = (pathname: string, href: string) =>
  // "/admin/menu" is also a prefix of the other menu pages, so it matches exactly.
  href === "/admin/menu" ? pathname === href : pathname.startsWith(href);

export function AdminNav({ role, name, signOut }: { role: StaffRole; name: string; signOut: ReactNode }) {
  const pathname = usePathname();
  const links = role === "OWNER" ? OWNER_LINKS : [ORDERS, PRODUCTS];
  // Phones fit four tabs: three everyday pages, and the rest under "More".
  const tabs = role === "OWNER" ? [ORDERS, PRODUCTS, HISTORY] : links;
  const more = links.filter((link) => !tabs.includes(link));
  const [moreOpen, setMoreOpen] = useState(false);
  // The tapped tab lights up at once, without waiting for its page.
  const { tapped, setTapped } = useNavPending();
  const current = tapped ?? pathname;
  useEffect(() => setMoreOpen(false), [pathname]);
  const tap = (href: string) => (event: MouseEvent) => {
    // A modified click opens another tab; this one isn't going anywhere.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    setTapped(href);
    setMoreOpen(false);
  };

  const brand = (
    <span className="text-lg font-bold tracking-tight">
      Hat Gao <span className="text-sm font-medium text-stone-400">Admin</span>
    </span>
  );
  const sideLink = ({ href, label, icon: Icon }: (typeof OWNER_LINKS)[number]) => (
    <Link
      key={href}
      href={href}
      onClick={tap(href)}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
        isActive(current, href) ? "bg-red-50 text-hg-red" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900",
      )}
    >
      <Icon className="h-5 w-5" />
      {label}
    </Link>
  );
  const tabClass = (active: boolean) =>
    cn(
      "flex flex-1 flex-col items-center gap-1 py-2.5 text-xs font-medium transition-[color,transform] active:scale-95",
      active ? "text-hg-red" : "text-stone-500",
    );

  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-stone-200 bg-white lg:flex print:hidden!">
        <div className="px-6 py-6">{brand}</div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3">{links.map(sideLink)}</nav>
        <div className="border-t border-stone-200 p-3">
          <p className="truncate px-3 pb-1 text-xs text-stone-500">
            {name} · {role === "OWNER" ? "Owner" : "Staff"}
          </p>
          {signOut}
        </div>
      </aside>

      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-stone-200 bg-white px-4 py-2 lg:hidden print:hidden">
        {brand}
        {signOut}
      </header>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
        {moreOpen && <nav className="admin-sheet space-y-1 border-b border-stone-200 p-3">{more.map(sideLink)}</nav>}
        <nav className="flex">
          {tabs.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} onClick={tap(href)} className={tabClass(!moreOpen && isActive(current, href))}>
              <Icon className="h-5 w-5" />
              {label}
            </Link>
          ))}
          {more.length > 0 && (
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
              className={tabClass(moreOpen || more.some((link) => isActive(current, link.href)))}
            >
              <MoreHorizontal className="h-5 w-5" />
              More
            </button>
          )}
        </nav>
      </div>
    </>
  );
}
