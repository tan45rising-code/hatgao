import { redirect } from "next/navigation";

/** Signing in lands on the kitchen board — the page staff are there for. */
export default function AdminHomePage() {
  redirect("/admin/orders");
}
