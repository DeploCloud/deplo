"use client";

import * as React from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useRunningUpdate } from "@/components/layout/update-state";
import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import type { UpdateInfo } from "@/components/settings/updates/deplo-updates-state";

// The top bar loads this: the type import keeps the Updates page out of its bundle.
const PRODUCT = "Deplo";

export type UpdateOffer = Pick<
  UpdateInfo,
  "updateAvailable" | "next" | "strandedServers" | "strandedExtensions"
> & { dev?: Pick<NonNullable<UpdateInfo["dev"]>, "sha" | "blocked"> | null };

// The one Update confirmation, from the Updates page and from the top bar's chip alike.
export function UpdateDeploConfirm({
  offer,
  fleetTotal,
  trigger,
  open,
  onOpenChange,
  onDone,
}: {
  offer: UpdateOffer;
  fleetTotal: number;
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onDone?: (res: ActionResult<unknown>) => void;
}) {
  const t = useTranslations("platform.updates");
  const { refresh } = useRunningUpdate();
  const dev = offer.dev && !offer.dev.blocked ? offer.dev : null;
  const target = dev
    ? t("commitTarget", { sha: dev.sha.slice(0, 7) })
    : offer.next;
  if (!offer.updateAvailable || !target) return null;

  async function start() {
    const res = await gqlAction(
      /* GraphQL */ `
        mutation UpdateDeplo($commit: String) {
          updateDeplo(commit: $commit) {
            version
            logPath
          }
        }
      `,
      { commit: dev?.sha ?? null },
    );
    onDone?.(res);
    // Also when refused: another admin's update may be the reason.
    await refresh();
    return res;
  }

  return (
    <ConfirmAction
      variant="default"
      open={open}
      onOpenChange={onOpenChange}
      title={
        fleetTotal > 0
          ? t("confirmTitleFleet", {
              product: PRODUCT,
              target,
              count: fleetTotal,
            })
          : t("confirmTitle", { product: PRODUCT, target })
      }
      description={t.rich(dev ? "confirmDev" : "confirmRelease", {
        product: PRODUCT,
        strong: (c) => <strong>{c}</strong>,
      })}
      consequence={t("confirmConsequence")}
      extra={
        <Stranded
          servers={offer.strandedServers ?? []}
          extensions={offer.strandedExtensions ?? []}
        />
      }
      confirmLabel={t("update")}
      trigger={trigger}
      onConfirm={start}
    />
  );
}

// What the new version leaves behind: offline servers it refuses until they come back, and extensions it cannot run.
function Stranded({
  servers,
  extensions,
}: {
  servers: NonNullable<UpdateInfo["strandedServers"]>;
  extensions: NonNullable<UpdateInfo["strandedExtensions"]>;
}) {
  const t = useTranslations("platform.updates");
  if (servers.length + extensions.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm">
      {servers.map((s) => (
        <li key={s.id} className="flex items-start gap-1.5">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
          <span>
            {s.version
              ? t.rich("strandedOn", {
                  name: s.name,
                  version: s.version,
                  strong: (c) => <strong>{c}</strong>,
                })
              : t.rich("stranded", {
                  name: s.name,
                  strong: (c) => <strong>{c}</strong>,
                })}
          </span>
        </li>
      ))}
      {extensions.map((e) => (
        <li key={e.id} className="flex items-start gap-1.5">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
          <span>
            {t.rich(`strandedExtension.${e.needs}`, {
              name: e.name,
              product: PRODUCT,
              version: e.version,
              strong: (c) => <strong>{c}</strong>,
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}
