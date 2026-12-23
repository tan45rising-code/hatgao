import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const cardStyles = "rounded-2xl border border-stone-200 bg-white shadow-sm";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(cardStyles, "p-4 sm:p-5", className)} {...props} />;
}

/** A card holding rows separated by lines. */
export function List({ className, ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={cn(cardStyles, "divide-y divide-stone-100 overflow-hidden", className)} {...props} />;
}
