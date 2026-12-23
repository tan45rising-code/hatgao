import Link from "next/link";
import { prisma } from "@/server/db";
import { buttonVariants, Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { List } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Plus } from "lucide-react";
import { deleteGroupAction } from "./actions";

export default async function ModifierGroupsPage({
  searchParams,
}: {
  searchParams: Promise<{ confirm?: string }>;
}) {
  const { confirm } = await searchParams;

  const groups = await prisma.modifierGroup.findMany({
    where: { deletedAt: null },
    orderBy: { sortOrder: "asc" },
    include: { _count: { select: { modifiers: true } } },
  });

  return (
    <div>
      <PageHeader
        title="Modifier groups"
        description="Choices customers make, such as protein, rice or size."
        action={
          <Link href="/admin/menu/modifier-groups/new" className={buttonVariants({})}>
            <Plus className="h-4 w-4" />
            New group
          </Link>
        }
      />

      <List>
        {groups.map((group) => (
          <li key={group.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{group.name}</p>
              <p className="text-sm text-stone-500">
                {group._count.modifiers} options · choose {group.minSelect}–{group.maxSelect}
                {group.isRequired && " · required"}
              </p>
            </div>
            <Badge variant={group.isActive ? "success" : "neutral"}>{group.isActive ? "Active" : "Inactive"}</Badge>
            {confirm === group.id ? (
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">Delete?</span>
                <form action={deleteGroupAction.bind(null, group.id)}>
                  <Button type="submit" size="sm">
                    Confirm
                  </Button>
                </form>
                <Link href="/admin/menu/modifier-groups" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Cancel
                </Link>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link href={`/admin/menu/modifier-groups/${group.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Edit
                </Link>
                <Link
                  href={`/admin/menu/modifier-groups?confirm=${group.id}`}
                  className={buttonVariants({ variant: "destructive", size: "sm" })}
                >
                  Delete
                </Link>
              </div>
            )}
          </li>
        ))}
      </List>
    </div>
  );
}
