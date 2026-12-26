"use client";

import * as React from "react";
import { AppWindow, ArrowUpRight, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ExtensionIcon } from "@/components/layout/extension-pages";
import { LivePulse } from "@/components/layout/team-pulse";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { RowActions } from "@/components/shared/row-actions";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Link from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import type { ExtensionPageLink } from "@/lib/data/extension-pages";
import type {
  AppSlot,
  BadgeTone,
  SlotAction,
} from "@/lib/data/extension-slots";
import { useRouter } from "@/lib/nav";
import type { ActionResult } from "@/lib/result";
import { callFunction, fetchToken, type Token } from "./call-client";
import { onDemand } from "@/components/shared/on-demand";
import { useLastShown } from "@/components/shared/use-last-shown";
import { pageHref } from "./page-href";

const SlotDialog = onDemand(() =>
  import("./slot-dialog").then((m) => m.SlotDialog),
);

const TONES: Record<BadgeTone, BadgeProps["variant"]> = {
  neutral: "muted",
  success: "success",
  warning: "warning",
  error: "destructive",
};

type Opened = { slot: AppSlot; page: ExtensionPageLink; token: Token };

/** What the installed extensions draw on an app's page: Deplo draws it, from the manifest and the worker's last badge. */
export function AppSlots({
  app,
  slots,
}: {
  app: { id: string; name: string };
  slots: AppSlot[];
}) {
  const router = useRouter();
  // Kept here, not in its row: a failure in the open page takes the row away, never what was typed.
  const [opened, setOpened] = React.useState<Opened | null>(null);
  const last = useLastShown(opened?.slot ?? null);
  const slot = last ?? slots.find((s) => s.frame);
  return (
    <>
      {slots.length > 0 && (
        <Card className="divide-y divide-border">
          <LivePulse kind="extension" />
          {slots.map((s) => (
            <SlotRow
              key={s.installationId}
              app={app}
              slot={s}
              onOpen={setOpened}
            />
          ))}
        </Card>
      )}
      {slot?.frame && (
        <SlotDialog
          slot={slot}
          frame={slot.frame}
          appId={app.id}
          open={opened !== null}
          opened={opened}
          onOpen={(page) => setOpened((o) => o && { ...o, page })}
          onClose={() => {
            setOpened(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

function SlotRow({
  app,
  slot,
  onOpen,
}: {
  app: { id: string; name: string };
  slot: AppSlot;
  onOpen: (opened: Opened) => void;
}) {
  const t = useTranslations("app.extensions");
  const router = useRouter();
  const [running, setRunning] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState<SlotAction | null>(null);

  async function run(fn: string): Promise<ActionResult> {
    try {
      await callFunction(
        slot.installationId,
        fn,
        { appId: app.id },
        async () => (await fetchToken(slot.installationId))?.token ?? null,
      );
      return { ok: true };
    } catch (e) {
      const { code, message } = (e ?? {}) as {
        code?: string;
        message?: string;
      };
      return {
        ok: false,
        error:
          message && message !== code
            ? message
            : t("failed", { name: slot.name }),
      };
    } finally {
      router.refresh();
    }
  }

  async function open(page: ExtensionPageLink) {
    const token = await fetchToken(slot.installationId);
    if (token) onOpen({ slot, page, token });
    else toast.error(t("failed", { name: slot.name }));
  }

  async function act(a: SlotAction) {
    if ("page" in a && !a.modal) return router.push(pageHref(a.page, app.id));
    if ("fn" in a && a.sensitive) return setConfirming(a);
    setRunning(a.label);
    if ("page" in a) await open(a.page);
    else {
      const res = await run(a.fn);
      if (!res.ok) toast.error(res.error);
    }
    setRunning(null);
  }

  return (
    <div className="flex min-h-14 items-center gap-3 px-4 py-3">
      <ExtensionIcon
        url={slot.iconUrl}
        className="size-4 shrink-0 text-muted-foreground"
      />
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        {slot.page ? (
          <Link
            href={pageHref(slot.page, app.id)}
            className="truncate font-medium hover:underline"
          >
            {slot.title}
          </Link>
        ) : (
          <span className="truncate font-medium">{slot.title}</span>
        )}
        {slot.badge && (
          <Badge variant={TONES[slot.badge.tone]} className="min-w-0">
            <span className="truncate">{slot.badge.label}</span>
          </Badge>
        )}
      </div>
      <RowActions
        title={slot.title}
        actions={slot.actions.map((a) => ({
          label: a.label,
          icon: iconOf(a),
          disabled: running !== null,
          onSelect: () => void act(a),
        }))}
      >
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {slot.actions.map((a) => {
            const Icon = iconOf(a);
            return (
              <Button
                key={a.label}
                size="sm"
                variant="outline"
                disabled={running !== null}
                onClick={() => void act(a)}
              >
                {running === a.label ? <Spinner /> : <Icon />}
                {a.label}
              </Button>
            );
          })}
        </div>
      </RowActions>

      {confirming && "fn" in confirming && (
        <ConfirmAction
          open
          onOpenChange={(v) => !v && setConfirming(null)}
          variant="default"
          title={confirming.label}
          description={t.rich("confirm", {
            name: slot.name,
            app: app.name,
            strong: (c) => <strong>{c}</strong>,
          })}
          confirmLabel={confirming.label}
          onConfirm={() => run(confirming.fn)}
        />
      )}
    </div>
  );
}

const iconOf = (a: SlotAction) =>
  "fn" in a ? Play : a.modal ? AppWindow : ArrowUpRight;
