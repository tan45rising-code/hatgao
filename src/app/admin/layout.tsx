import type { ReactNode } from "react";
import { Be_Vietnam_Pro } from "next/font/google";

/** Font and base colours only. The signed-in shell lives in `(protected)/layout.tsx`,
 * because this one also wraps the login page. */
const font = Be_Vietnam_Pro({ subsets: ["latin", "vietnamese"], weight: ["400", "500", "600", "700"] });

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return <div className={`${font.className} min-h-screen bg-stone-100 text-stone-900 antialiased`}>{children}</div>;
}
