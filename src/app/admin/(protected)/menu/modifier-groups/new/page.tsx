import { PageHeader } from "@/components/ui/page-header";
import { GroupForm } from "../group-form";
import { createGroupAction } from "../actions";

export default async function NewModifierGroupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <div>
      <PageHeader title="New modifier group" back={{ href: "/admin/menu/modifier-groups", label: "Modifier groups" }} />
      <GroupForm action={createGroupAction} error={error} />
    </div>
  );
}
