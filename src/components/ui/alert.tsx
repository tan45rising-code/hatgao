import type { HTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva("rounded-xl border px-4 py-3 text-sm font-medium", {
  variants: {
    variant: {
      error: "border-red-200 bg-red-50 text-red-800",
      success: "border-emerald-200 bg-emerald-50 text-emerald-800",
      warning: "border-amber-200 bg-amber-50 text-amber-900",
    },
  },
  defaultVariants: { variant: "error" },
});

export function Alert({
  className,
  variant,
  ...props
}: HTMLAttributes<HTMLParagraphElement> & VariantProps<typeof alertVariants>) {
  return <p className={cn(alertVariants({ variant }), className)} {...props} />;
}
