"use client";

import * as React from "react";
import { AppWindow, ArrowUpRight, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { onDemand } from "@/components/shared/on-demand";
import { useLastShown } from "@/components/shared/use-last-shown";
import type { ExtensionPageLink } from "@/lib/data/extensions/pages";
import type { ExtensionSlot, SlotAction } from "@/lib/data/extensions/slots";
import { useRouter } from "@/lib/nav";
import type { ActionResult } from "@/lib/result";
import { callFunction, fetchToken, type Token } from "./call-client";
import { pageHref, type SlotTarget } from "./page-href";

const SlotDialog = onDemand(() =>
  import("./slot-dialog").then((m) => m.SlotDialog),
);

/** What a slot sits on: what its function receives, and the name a confirmation says. */
export interface SlotOn extends SlotTarget {
  name?: string;
}

interface Act {
  act: (slot: ExtensionSlot, action: SlotAction, on?: SlotOn) => void;
  /** The action that is running, one at a time. */
  running: SlotAction | null;
}

const Context = React.createContext<Act>({ act: () => {}, running: null });

export const useSlotActions = () => React.useContext(Context);

type Opened = {
  slot: ExtensionSlot;
  on: SlotOn;
  page: ExtensionPageLink;
  token: Token;
};
type Asked = { slot: ExtensionSlot; on: SlotOn; label: string; fn: string };

/** Runs what a person picks in any slot. It sits in the shell, so a page open in a dialog outlives the row, menu or search it came from. */
export function SlotActionsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = useTranslations("app.extensions");
  const router = useRouter();
  const [running, setRunning] = React.useState<SlotAction | null>(null);
  const [opened, setOpened] = React.useState<Opened | null>(null);
  const [asked, setAsked] = React.useState<Asked | null>(null);
  const last = useLastShown(opened);
  const question = useLastShown(asked);

  const act = React.useCallback(
    async (slot: ExtensionSlot, a: SlotAction, on: SlotOn = {}) => {
      if ("page" in a && !(a.modal && slot.frame))
        return router.push(pageHref(a.page, on));
      if ("fn" in a && a.sensitive)
        return setAsked({ slot, on, label: a.label, fn: a.fn });
      setRunning(a);
      try {
        if ("page" in a) {
          const token = await fetchToken(slot.installationId);
          setOpened({ slot, on, page: a.page, token });
        } else await run(slot, a.fn, on);
      } catch (e) {
        toast.error(reason(e) ?? t("failed", { name: slot.name }));
      } finally {
        setRunning(null);
        router.refresh();
      }
    },
    [router, t],
  );
  const value = React.useMemo<Act>(
    () => ({ act: (...args) => void act(...args), running }),
    [act, running],
  );

  async function confirmed({ slot, fn, on }: Asked): Promise<ActionResult> {
    try {
      await run(slot, fn, on);
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: reason(e) ?? t("failed", { name: slot.name }),
      };
    } finally {
      router.refresh();
    }
  }

  return (
    <Context value={value}>
      {children}
      {last?.slot.frame && (
        <SlotDialog
          slot={last.slot}
          frame={last.slot.frame}
          target={last.on}
          open={opened !== null}
          opened={opened}
          onOpen={(page) => setOpened((o) => o && { ...o, page })}
          onClose={() => {
            setOpened(null);
            router.refresh();
          }}
        />
      )}
      {question && (
        <ConfirmAction
          open={asked !== null}
          onOpenChange={(v) => !v && setAsked(null)}
          variant="default"
          title={question.label}
          description={
            question.on.name
              ? t.rich("confirm", {
                  name: question.slot.name,
                  app: question.on.name,
                  strong: (c) => <strong>{c}</strong>,
                })
              : t("confirmAlone", { name: question.slot.name })
          }
          confirmLabel={question.label}
          onConfirm={() => confirmed(question)}
        />
      )}
    </Context>
  );
}

async function run(
  { installationId }: ExtensionSlot,
  fn: string,
  { appId, deploymentId, databaseId }: SlotOn,
) {
  await callFunction(
    installationId,
    fn,
    {
      ...(appId ? { appId } : {}),
      ...(deploymentId ? { deploymentId } : {}),
      ...(databaseId ? { databaseId } : {}),
    },
    async () => (await fetchToken(installationId)).token,
  );
}

function reason(e: unknown): string | null {
  const { code, message } = (e ?? {}) as { code?: string; message?: string };
  return message && message !== code ? message : null;
}

export const slotIcon = (a: SlotAction) =>
  "fn" in a ? Play : a.modal ? AppWindow : ArrowUpRight;
