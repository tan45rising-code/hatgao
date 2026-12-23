import Link from "next/link";
import { cn } from "@/lib/utils";

/** Category chips above the product list. They scroll sideways on a phone. */
export function CategoryFilter({ categories, current }: { categories: { id: string; name: string }[]; current?: string }) {
  const chips = [{ id: "", name: "All" }, ...categories];
  return (
    <nav aria-label="Filter by category" className="scrollbar-none -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:px-0">
      {chips.map((c) => (
        <Link
          key={c.id}
          href={c.id ? `/admin/menu/products?category=${c.id}` : "/admin/menu/products"}
          className={cn(
            "shrink-0 rounded-full border px-4 py-2 text-sm font-medium",
            (current ?? "") === c.id
              ? "border-stone-900 bg-stone-900 text-white"
              : "border-stone-300 bg-white text-stone-600 hover:bg-stone-50",
          )}
        >
          {c.name}
        </Link>
      ))}
    </nav>
  );
}
