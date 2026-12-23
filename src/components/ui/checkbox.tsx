import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * A native `<input type="checkbox">`, not a Radix primitive — no
 * client-side state or portal needed for a plain boolean toggle in a form.
 * Styled to read as a real checkbox rather than the browser default.
 */
export const Checkbox = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      type="checkbox"
      className={cn(
        "h-5 w-5 shrink-0 rounded border-stone-300 accent-hg-red",
        className,
      )}
      {...props}
    />
  ),
);
Checkbox.displayName = "Checkbox";
