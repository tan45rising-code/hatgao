import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { fieldStyles } from "./field-styles";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldStyles, "min-h-11", className)} {...props} />
));
Input.displayName = "Input";
