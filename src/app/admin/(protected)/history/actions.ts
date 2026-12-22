"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { parsePriceToCents } from "@/lib/money";
import { refundOrder } from "@/server/payments/refund";

async function requireOwner() {
  const session = await auth();
  if (!session) redirect("/admin/login");
  // A Server Action can be invoked from any page URL, so middleware's route
  // check isn't enough on its own. Refunds are money going out.
  if (session.user.role !== "OWNER") redirect("/admin");
  return session;
}

export type RefundFormState = { ok?: boolean; error?: string };

export async function refundAction(_previous: RefundFormState, formData: FormData): Promise<RefundFormState> {
  const session = await requireOwner();
  const orderId = String(formData.get("orderId") ?? "");

  let amountCents: number;
  try {
    amountCents = parsePriceToCents(String(formData.get("amount") ?? ""));
  } catch {
    return { error: "Enter the amount like 8.50." };
  }

  const result = await refundOrder({
    orderId,
    amountCents,
    expectedRefundedCents: Number(formData.get("expectedRefunded")),
    reason: String(formData.get("reason") ?? ""),
    actorId: session.user.id,
  });

  revalidatePath(`/admin/history/${orderId}`);
  return result.ok ? { ok: true } : { error: result.error };
}
