"use client";

/**
 * A delete button that asks "Delete?" right where it is. No navigation, so the
 * page stays where the owner was scrolled to. The server action must not
 * redirect, for the same reason.
 */

import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

function Confirm() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Deleting…" : "Confirm"}
    </Button>
  );
}

export function ConfirmDelete({
  action,
  label,
  children = "Delete",
}: {
  action: () => Promise<void>;
  /** Says what gets deleted, for screen readers. */
  label: string;
  children?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);

  if (!asking) {
    return (
      <Button type="button" variant="destructive" size="sm" aria-label={label} onClick={() => setAsking(true)}>
        {children}
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm font-medium">Delete?</span>
      <form action={action}>
        <Confirm />
      </form>
      <Button type="button" variant="secondary" size="sm" onClick={() => setAsking(false)}>
        Cancel
      </Button>
    </div>
  );
}
