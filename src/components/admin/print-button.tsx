"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Phones and desktops both offer "Save as PDF" from the print dialog. */
export function PrintButton() {
  return (
    <Button type="button" onClick={() => window.print()}>
      <Printer className="h-4 w-4" />
      Print or save PDF
    </Button>
  );
}
