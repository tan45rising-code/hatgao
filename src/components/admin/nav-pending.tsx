"use client";

/**
 * Shows a placeholder from the moment a tab is tapped until its page arrives.
 *
 * Deliberately not Next's `loading.tsx`: with those files in place, a server
 * action that only revalidates (delete, for one) never updated the screen.
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PageSkeleton } from "./page-skeleton";

const NavPending = createContext<{ tapped: string | null; setTapped: (href: string) => void }>({
  tapped: null,
  setTapped: () => {},
});

export const useNavPending = () => useContext(NavPending);

export function NavPendingProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [tapped, setTapped] = useState<string | null>(null);
  useEffect(() => setTapped(null), [pathname]);
  return <NavPending.Provider value={{ tapped, setTapped }}>{children}</NavPending.Provider>;
}

export function PendingPage({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { tapped } = useNavPending();
  const pending = tapped !== null && tapped !== pathname;
  return (
    <>
      {pending && (
        <div className="admin-page">
          <PageSkeleton />
        </div>
      )}
      <div className="admin-page" hidden={pending}>
        {children}
      </div>
    </>
  );
}
