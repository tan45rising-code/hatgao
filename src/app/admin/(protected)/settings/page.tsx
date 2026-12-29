import type { ReactNode } from "react";
import { getSettings } from "@/server/settings/get-settings";
import { readWoltConfig } from "@/server/delivery/config";
import { ActionForm } from "@/components/admin/action-form";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { updateSettingsAction } from "./actions";

function Field({ label, hint, ...props }: { label: string; hint?: string } & React.ComponentProps<typeof Input>) {
  return (
    <div>
      <Label htmlFor={props.name}>{label}</Label>
      <Input id={props.name} {...props} />
      {hint && <p className="mt-1 text-xs text-stone-500">{hint}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="space-y-4">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </Card>
  );
}

function Toggle({ label, name, checked }: { label: string; name: string; checked: boolean }) {
  return (
    <label className="flex items-center gap-3 text-sm font-medium">
      <Checkbox name={name} defaultChecked={checked} />
      {label}
    </label>
  );
}

export default async function SettingsPage() {
  const settings = await getSettings();
  const euros = (cents: number) => (cents / 100).toFixed(2);

  return (
    <div className="max-w-3xl">
      <PageHeader title="Service settings" description="What customers can order, and how long you quote." />
      <ActionForm action={updateSettingsAction} submitLabel="Save settings" className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Section title="Pickup">
            <Toggle label="Accepting pickup orders" name="pickupEnabled" checked={settings.pickupEnabled} />
            <Field label="Minimum order (€)" name="minOrderPickup" inputMode="decimal" defaultValue={euros(settings.minOrderPickupCents)} />
            <Field
              label="Collection discount (%)"
              name="pickupDiscountPercent"
              inputMode="decimal"
              defaultValue={settings.pickupDiscountBps / 100}
              hint="Taken off every online order the customer collects. 0 turns it off."
            />
          </Section>
          <Section title="Delivery (Wolt)">
            <Toggle label="Accepting delivery orders" name="deliveryEnabled" checked={settings.deliveryEnabled} />
            {!readWoltConfig() && (
              <Alert variant="warning">Wolt isn&apos;t set up on this server, so customers only see collection.</Alert>
            )}
            <Field label="Minimum order (€)" name="minOrderDelivery" inputMode="decimal" defaultValue={euros(settings.minOrderDeliveryCents)} />
          </Section>
        </div>
        <Section title="Kitchen">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Prep time (minutes)" name="defaultPrepMinutes" type="number" defaultValue={settings.defaultPrepMinutes} />
            <Field
              label="Peak prep time (minutes)"
              name="peakPrepMinutes"
              type="number"
              defaultValue={settings.peakPrepMinutes}
              hint="Used 12:00–14:30 and 18:30–21:30."
            />
            <Field
              label="Large order warning (items)"
              name="largeOrderItemThreshold"
              type="number"
              defaultValue={settings.largeOrderItemThreshold}
            />
          </div>
        </Section>
      </ActionForm>
    </div>
  );
}
