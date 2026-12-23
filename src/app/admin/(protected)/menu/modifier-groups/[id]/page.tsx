import { notFound } from "next/navigation";
import { prisma } from "@/server/db";
import { ConfirmDelete } from "@/components/admin/confirm-delete";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Card, List } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatCents } from "@/lib/money";
import { GroupForm } from "../group-form";
import {
  updateGroupAction,
  createModifierAction,
  deleteModifierAction,
  toggleModifierAvailabilityAction,
} from "../actions";

export default async function EditModifierGroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;

  const group = await prisma.modifierGroup.findUnique({
    where: { id },
    include: { modifiers: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" } } },
  });
  if (!group || group.deletedAt) notFound();

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <PageHeader title={`Edit ${group.name}`} back={{ href: "/admin/menu/modifier-groups", label: "Modifier groups" }} />
        <GroupForm action={updateGroupAction.bind(null, group.id)} group={group} error={error} />
      </div>

      <section className="space-y-4">
        <h2 className="text-lg font-bold">Options</h2>
        {group.modifiers.length > 0 && (
          <List>
            {group.modifiers.map((modifier) => (
              <li key={modifier.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{modifier.name}</p>
                  <p className="text-sm text-stone-500">
                    {modifier.priceDeltaCents === 0 ? "No extra cost" : formatCents(modifier.priceDeltaCents)}
                    {modifier.isDefault && " · selected by default"}
                  </p>
                </div>
                <form action={toggleModifierAvailabilityAction.bind(null, group.id, modifier.id)}>
                  <button type="submit" className="cursor-pointer py-2" title="Tap to change">
                    <Badge variant={modifier.isAvailable ? "success" : "neutral"}>
                      {modifier.isAvailable ? "Available" : "Unavailable"}
                    </Badge>
                  </button>
                </form>
                <ConfirmDelete
                  action={deleteModifierAction.bind(null, group.id, modifier.id)}
                  label={`Delete ${modifier.name}`}
                />
              </li>
            ))}
          </List>
        )}

        <Card>
          <p className="mb-3 font-semibold">Add an option</p>
          <form action={createModifierAction.bind(null, group.id)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="modifierName">Name</Label>
              <Input id="modifierName" name="name" required placeholder="Duck" />
            </div>
            <div>
              <Label htmlFor="priceDelta">Extra cost (€, 0 if free)</Label>
              <Input id="priceDelta" name="priceDelta" inputMode="decimal" placeholder="0" />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Checkbox name="isDefault" />
              Selected by default
            </label>
            <div className="sm:col-span-2">
              <Button type="submit">Add option</Button>
            </div>
          </form>
        </Card>
      </section>
    </div>
  );
}
