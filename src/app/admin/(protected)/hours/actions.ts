"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/server/db";
import { recordAuditLog } from "@/server/audit/log";
import { parseOpenHours } from "@/lib/opening-hours";
import type { FormResult } from "@/components/admin/action-form";

async function requireOwner() {
  const session = await auth();
  if (!session) redirect("/admin/login");
  return session;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export async function updateOpeningHoursAction(formData: FormData): Promise<FormResult> {
  const session = await requireOwner();

  const rows = [];
  for (const [day, name] of DAY_NAMES.entries()) {
    const isClosed = formData.get(`isClosed-${day}`) === "on";
    const parsed = parseOpenHours(String(formData.get(`opensAt-${day}`) ?? ""), String(formData.get(`closesAt-${day}`) ?? ""));
    if ("error" in parsed && !isClosed) return { ok: false, message: `${name}: ${parsed.error} Nothing was saved.` };
    // A closed day's times are never used, so anything unreadable gets the default.
    rows.push({ dayOfWeek: day, isClosed, ...("error" in parsed ? { opensAt: 720, closesAt: 1320 } : parsed) });
  }

  await prisma.$transaction(
    rows.map((row) =>
      prisma.openingHours.upsert({
        where: { dayOfWeek: row.dayOfWeek },
        update: { opensAt: row.opensAt, closesAt: row.closesAt, isClosed: row.isClosed },
        create: row,
      }),
    ),
  );

  await recordAuditLog({
    actorType: "STAFF",
    actorId: session.user.id,
    action: "OPENING_HOURS_UPDATED",
    entityType: "OpeningHours",
    after: { rows },
  });

  revalidatePath("/admin/hours");
  return { ok: true, message: "Hours saved." };
}

const exceptionSchema = z.object({
  date: z.string().min(1, "Date is required"),
  isClosed: z.coerce.boolean(),
  opensAt: z.string().optional(),
  closesAt: z.string().optional(),
  note: z.string().trim().optional(),
});

export async function addServiceExceptionAction(formData: FormData): Promise<FormResult> {
  const session = await requireOwner();

  const result = exceptionSchema.safeParse({
    date: formData.get("date"),
    isClosed: formData.get("isClosed") === "on",
    opensAt: formData.get("opensAt") || undefined,
    closesAt: formData.get("closesAt") || undefined,
    note: formData.get("note") || undefined,
  });
  if (!result.success || !/^\d{4}-\d{2}-\d{2}$/.test(result.data.date)) return { ok: false, message: "Choose a date." };
  const parsed = result.data;

  const hours = parsed.isClosed ? null : parseOpenHours(parsed.opensAt ?? "", parsed.closesAt ?? "");
  if (hours && "error" in hours) return { ok: false, message: `That day: ${hours.error}` };

  try {
    await prisma.serviceException.create({
      data: {
        date: new Date(`${parsed.date}T00:00:00Z`),
        isClosed: parsed.isClosed,
        opensAt: hours?.opensAt ?? null,
        closesAt: hours?.closesAt ?? null,
        note: parsed.note ?? null,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { ok: false, message: "That date already has an exception. Delete it first to change it." };
    }
    throw err;
  }

  await recordAuditLog({
    actorType: "STAFF",
    actorId: session.user.id,
    action: "SERVICE_EXCEPTION_ADDED",
    entityType: "ServiceException",
    after: parsed,
  });

  revalidatePath("/admin/hours");
  return { ok: true, message: "Exception added." };
}

export async function deleteServiceExceptionAction(formData: FormData): Promise<void> {
  const session = await requireOwner();
  const id = String(formData.get("id"));

  await prisma.serviceException.delete({ where: { id } });

  await recordAuditLog({
    actorType: "STAFF",
    actorId: session.user.id,
    action: "SERVICE_EXCEPTION_DELETED",
    entityType: "ServiceException",
    entityId: id,
  });

  revalidatePath("/admin/hours");
}
