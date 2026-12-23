"use client";

/**
 * A form that says whether it saved. Submits from `onSubmit` rather than
 * `action`, so React doesn't reset the boxes and a mistyped value stays put
 * to be corrected.
 */

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, type ButtonProps } from "@/components/ui/button";

export type FormResult = { ok: boolean; message: string };

export function ActionForm({
  action,
  submitLabel,
  submitVariant,
  resetOnSuccess = false,
  className,
  children,
}: {
  action: (formData: FormData) => Promise<FormResult>;
  submitLabel: string;
  submitVariant?: ButtonProps["variant"];
  resetOnSuccess?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setResult(null);
    startTransition(async () => {
      try {
        const next = await action(data);
        setResult(next);
        if (next.ok && resetOnSuccess) form.reset();
      } catch {
        setResult({ ok: false, message: "That didn't save. Check your connection and try again." });
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} onChange={() => setResult(null)} className={className}>
      {children}
      {result && (
        <Alert role="status" variant={result.ok ? "success" : "error"}>
          {result.message}
        </Alert>
      )}
      <Button type="submit" variant={submitVariant} disabled={pending}>
        {pending ? "Saving…" : submitLabel}
      </Button>
    </form>
  );
}
