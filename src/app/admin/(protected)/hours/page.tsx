import { Trash2 } from "lucide-react";
import { prisma } from "@/server/db";
import { formatMinutes } from "@/server/menu/availability";
import { ActionForm } from "@/components/admin/action-form";
import { Button } from "@/components/ui/button";
import { Card, List } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { updateOpeningHoursAction, addServiceExceptionAction, deleteServiceExceptionAction } from "./actions";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// Monday first, as a restaurant reads its week.
const WEEK = [1, 2, 3, 4, 5, 6, 0];

export default async function HoursPage() {
  const [hours, exceptions] = await Promise.all([
    prisma.openingHours.findMany(),
    prisma.serviceException.findMany({ orderBy: { date: "asc" } }),
  ]);

  const byDay = new Map(hours.map((h) => [h.dayOfWeek, h]));

  return (
    <div className="max-w-3xl space-y-10">
      <section>
        <PageHeader
          title="Opening hours"
          description="Customers can order only inside these times. Noon is 12:00 PM; closing at 12:00 AM means midnight."
        />
        <ActionForm action={updateOpeningHoursAction} submitLabel="Save hours" className="space-y-4">
          <Card className="divide-y divide-stone-100 !py-1">
            {WEEK.map((day) => {
              const row = byDay.get(day);
              const name = DAY_NAMES[day];
              return (
                <div key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <span className="w-28 font-semibold">{name}</span>
                  <label className="ml-auto flex items-center gap-2 text-sm text-stone-600 sm:order-last">
                    <Checkbox name={`isClosed-${day}`} defaultChecked={row?.isClosed ?? false} />
                    Closed
                  </label>
                  <div className="flex w-full items-center gap-2 sm:w-auto">
                    <Input
                      type="time"
                      name={`opensAt-${day}`}
                      aria-label={`${name} opens`}
                      defaultValue={formatMinutes(row?.opensAt ?? 720)}
                      className="sm:w-36"
                    />
                    <span className="text-stone-400">to</span>
                    <Input
                      type="time"
                      name={`closesAt-${day}`}
                      aria-label={`${name} closes`}
                      defaultValue={formatMinutes(row?.closesAt ?? 1320)}
                      className="sm:w-36"
                    />
                  </div>
                </div>
              );
            })}
          </Card>
        </ActionForm>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-bold">Holidays and special days</h2>
        <p className="mb-4 text-sm text-stone-500">These replace the weekly hours for one date.</p>

        {exceptions.length > 0 && (
          <List className="mb-4">
            {exceptions.map((ex) => (
              <li key={ex.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span>
                  <span className="font-semibold">{ex.date.toISOString().slice(0, 10)}</span>
                  <span className="block text-stone-500">
                    {ex.isClosed ? "Closed" : `${formatMinutes(ex.opensAt ?? 0)}–${formatMinutes(ex.closesAt ?? 0)}`}
                    {ex.note && ` · ${ex.note}`}
                  </span>
                </span>
                <form action={deleteServiceExceptionAction}>
                  <input type="hidden" name="id" value={ex.id} />
                  <Button type="submit" variant="destructive" size="sm" aria-label="Delete">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </form>
              </li>
            ))}
          </List>
        )}

        <Card>
          <ActionForm
            action={addServiceExceptionAction}
            submitLabel="Add day"
            submitVariant="secondary"
            resetOnSuccess
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="date">Date</Label>
                <Input id="date" type="date" name="date" required />
              </div>
              <div>
                <Label htmlFor="note">Note (optional)</Label>
                <Input id="note" name="note" placeholder="e.g. Bank holiday" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox name="isClosed" defaultChecked />
              Closed all day
            </label>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="opensAt">Opens</Label>
                <Input id="opensAt" type="time" name="opensAt" />
              </div>
              <div>
                <Label htmlFor="closesAt">Closes</Label>
                <Input id="closesAt" type="time" name="closesAt" />
              </div>
            </div>
            <p className="text-xs text-stone-500">Times are only needed when the day isn&apos;t closed.</p>
          </ActionForm>
        </Card>
      </section>
    </div>
  );
}
