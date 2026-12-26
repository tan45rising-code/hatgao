import type { ReactNode } from "react";
import { LogOut } from "lucide-react";
import { auth, signOut } from "@/auth";
import { AdminNav } from "@/components/admin/admin-nav";
import { NavPendingProvider, PendingPage } from "@/components/admin/nav-pending";

/**
 * Shell for every authenticated admin page. Deliberately NOT at
 * `src/app/admin/layout.tsx` — that also wraps `/admin/login`, and this
 * layout assumes a session exists. `middleware.ts` is the actual gate; the
 * check below is just type-narrowing belt-and-braces.
 */
export default async function ProtectedAdminLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session) return null;

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/admin/login" });
  }

  const signOutButton = (
    <form action={handleSignOut}>
      <button
        type="submit"
        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900"
      >
        <LogOut className="h-4 w-4" />
        Sign out
      </button>
    </form>
  );

  return (
    <NavPendingProvider>
      <AdminNav role={session.user.role} name={session.user.name ?? "Staff"} signOut={signOutButton} />
      {/* Clear of the sidebar on large screens and of the bottom tabs on small ones. */}
      <main className="px-4 pb-28 pt-5 sm:px-6 lg:ml-60 lg:px-10 lg:pb-12 lg:pt-8 print:ml-0! print:p-0!">
        <div className="mx-auto max-w-5xl">
          <PendingPage>{children}</PendingPage>
        </div>
      </main>
    </NavPendingProvider>
  );
}
