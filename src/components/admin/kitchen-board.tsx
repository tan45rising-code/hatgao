"use client";

/**
 * Live kitchen order board: polls for new orders, sounds an alert until
 * every `PLACED` order has been Accepted or Rejected, and exposes the one
 * contextual action each order card needs.
 *
 * Audio: `public/sounds/kitchen-alert.m4a` ("Sparkle", chosen by Tan), looped
 * natively via the `<audio loop>` element rather than a JS interval —
 * simpler than the earlier synthesized-beep version, which had to
 * re-trigger itself on a timer since a Web Audio oscillator is a one-shot.
 *
 * Browsers block ANY audio element from playing without a prior user
 * gesture, so nothing plays until "Enable alert sound" is tapped. That
 * tap does a play()-then-immediately-pause() — the standard trick for
 * "unlocking" an `<audio>` element: it counts as the required user
 * gesture, so every *later* programmatic `.play()` call (triggered by a
 * poll finding a new order, not a click) is allowed to actually produce
 * sound. Skipping this step is why a naive `audioRef.current.play()`
 * from inside the polling effect below would silently do nothing on an
 * iPad that hasn't had the button tapped yet.
 *
 * Persisting "armed" (`SOUND_ARMED_STORAGE_KEY`): this component remounts
 * — losing all its state, including `soundArmed` — every time staff
 * navigate to a different admin page and back, e.g. tapping "Categories"
 * then "Orders" again. Without this, that meant re-tapping "Enable alert
 * sound" after every single navigation, which is exactly the complaint.
 * The fix leans on a real browser behavior rather than faking one:
 * client-side navigation (React Router / Next's `<Link>`) never reloads
 * the document, so the browser's own "has this page had a user gesture
 * yet" flag survives the remount even though React state doesn't — a
 * fresh, silent play()-then-pause() on mount succeeds without asking
 * again. Only a genuine full page reload (hard refresh, new login)
 * actually clears that flag, and in that case the silent attempt below
 * rejects and the button correctly reappears — there's no way around a
 * real browser security restriction, so this doesn't try to fake past
 * that case, only past the "just clicking around inside the app" one.
 */

import { useEffect, useRef, useState } from "react";
import { ClipboardList, Volume2 } from "lucide-react";
import { OrderCard } from "@/components/admin/order-card";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import {
  acceptOrderAction,
  advanceOrderStatusAction,
  pollActiveOrdersAction,
  rejectOrderAction,
  type KitchenActionResult,
} from "@/app/admin/(protected)/orders/actions";
import type { KitchenOrderSummary } from "@/server/orders/list-active";
import type { OrderStatus } from "@/server/orders/state-machine";

const POLL_INTERVAL_MS = 4500;
const SOUND_ARMED_STORAGE_KEY = "hatgao-kitchen-sound-armed";

export function KitchenBoard({ initialOrders }: { initialOrders: KitchenOrderSummary[] }) {
  const [orders, setOrders] = useState(initialOrders);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [soundArmed, setSoundArmed] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const hasNewOrders = orders.some((o) => o.status === "PLACED");

  function armSound() {
    const audio = audioRef.current;
    if (!audio) return;
    audio
      .play()
      .then(() => {
        audio.pause();
        audio.currentTime = 0;
      })
      .catch(() => {
        // Some browsers still refuse even this — mark armed anyway so the
        // effect below at least tries; worst case, no sound, same as today.
      })
      .finally(() => {
        setSoundArmed(true);
        localStorage.setItem(SOUND_ARMED_STORAGE_KEY, "true");
      });
  }

  // Auto-re-arm on mount if this browser was armed before — see the
  // file-level doc comment for why this is allowed to work silently
  // rather than being a fake shortcut.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || localStorage.getItem(SOUND_ARMED_STORAGE_KEY) !== "true") return;

    audio
      .play()
      .then(() => {
        audio.pause();
        audio.currentTime = 0;
        setSoundArmed(true);
      })
      .catch(() => {
        // A real page reload since it was last armed — the browser's
        // gesture flag is genuinely gone. Clear the stale flag so this
        // doesn't keep silently failing on every future mount too.
        localStorage.removeItem(SOUND_ARMED_STORAGE_KEY);
      });
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!soundArmed || !audio) return;

    if (hasNewOrders) {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else {
      audio.pause();
      audio.currentTime = 0;
    }
  }, [soundArmed, hasNewOrders]);

  useEffect(() => {
    let failures = 0;
    const poll = async () => {
      try {
        const result = await pollActiveOrdersAction();
        setOrders(result.orders);
        failures = 0;
        setOffline(false);
      } catch {
        // No network, a tablet waking up, or a new version of the site. One
        // miss is ignored; after that staff must know the list may be stale.
        failures += 1;
        if (failures >= 2) setOffline(true);
      }
    };
    // At once as well: the page may come from the browser's 30-second cache.
    void poll();
    const timer = setInterval(poll, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  async function run(orderId: string, action: () => Promise<KitchenActionResult>, fallback: string) {
    setBusyOrderId(orderId);
    setError(null);
    try {
      const result = await action();
      setOrders(result.orders);
      if (!result.ok) setError(result.error ?? fallback);
      else if (result.warning) setError(result.warning);
    } catch {
      setError("Couldn't reach the server. Check what the order shows before trying again.");
    } finally {
      setBusyOrderId(null);
    }
  }

  const handleAccept = (orderId: string, version: number) =>
    run(orderId, () => acceptOrderAction(orderId, version), "Couldn't accept the order.");

  const handleReject = (orderId: string, version: number, reason: string) =>
    run(orderId, () => rejectOrderAction(orderId, version, reason), "Couldn't reject the order.");

  const handleAdvance = (orderId: string, version: number, to: OrderStatus) =>
    run(orderId, () => advanceOrderStatusAction(orderId, version, to), "Couldn't update the order.");

  return (
    <div>
      <audio ref={audioRef} src="/sounds/kitchen-alert.m4a" loop preload="auto" />

      <PageHeader
        title="Orders"
        description={orders.length === 0 ? undefined : `${orders.length} active`}
        action={
          !soundArmed && (
            <Button onClick={armSound}>
              <Volume2 className="h-4 w-4" />
              Enable alert sound
            </Button>
          )
        }
      />

      {offline && (
        <Alert className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <span>Not connected. New orders may not be showing. Check the internet, then reload.</span>
          <Button size="sm" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </Alert>
      )}

      {error && <Alert className="mb-4">{error}</Alert>}

      {orders.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 !py-16 text-stone-500">
          <ClipboardList className="h-8 w-8 text-stone-300" />
          <p className="text-sm font-medium">No active orders.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {orders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              busy={busyOrderId === order.id}
              onAccept={() => handleAccept(order.id, order.version)}
              onReject={(reason) => handleReject(order.id, order.version, reason)}
              onAdvance={(to) => handleAdvance(order.id, order.version, to)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
