"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { Cloud, Fingerprint, Plus, Usb } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { Bone } from "@/components/ui/skeleton";
import { RowActions } from "@/components/shared/row-actions";
import { gqlAction } from "@/lib/graphql-client";
import { describeUserAgent } from "@/lib/auth/user-agent";
import {
  createPasskeyCredential,
  passkeyError,
  passkeysSupported,
} from "@/lib/auth/passkey-client";
import type { PasskeyDTO, PasskeyKind } from "@/lib/data/account/passkeys";
import { useFormats } from "@/lib/i18n/format";
import { SecurityRow } from "./security-row";
import { PasskeyActions } from "./passkey-actions";
import { AddPasskeyDialog } from "./add-passkey-dialog";

export const START = /* GraphQL */ `
  mutation StartPasskeyRegistration($password: String!, $code: String) {
    startPasskeyRegistration(password: $password, code: $code)
  }
`;

// The label of each kind is security.passkeys.kind.<kind>.
const KIND_ICON: Record<
  PasskeyKind,
  React.ComponentType<{ className?: string }>
> = {
  synced: Cloud,
  device: Fingerprint,
  securityKey: Usb,
};

// A key under security.passkeys.blocked, or null when a passkey can be added.
function passkeyBlockedReason(
  panelUrl: string | null,
  rpId: string | null,
): "noAddress" | "noHttps" | null {
  if (!panelUrl) return "noAddress";
  if (!rpId) return "noHttps";
  return null;
}

export function PasskeysRow({
  passkeys,
  panelUrl,
  rpId,
  twoFactorEnabled,
  passkeyStanding,
  addOpen,
  onAddOpenChange,
  loading = false,
}: {
  loading?: boolean;
  passkeys: PasskeyDTO[];
  panelUrl: string | null;
  rpId: string | null;
  twoFactorEnabled: boolean;
  passkeyStanding: "none" | "idle" | "carrying";
  addOpen: boolean;
  onAddOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("security.passkeys");
  const router = useRouter();
  const only = passkeys.length === 1 ? passkeys[0] : null;
  const refresh = () => router.refresh();
  const blockedKey =
    passkeyBlockedReason(panelUrl, rpId) ??
    (!twoFactorEnabled && passkeyStanding === "idle" ? "passkeySession" : null);
  const blocked =
    blockedKey && t(`blocked.${blockedKey}`, { url: panelUrl ?? "" });

  const addButton = (
    // The page has one next step: two-factor first, a passkey once that is on.
    <Button
      size="sm"
      variant={
        twoFactorEnabled && passkeys.length === 0 ? "default" : "outline"
      }
      disabled={blocked !== null}
    >
      <Plus className="size-4" />
      {t("add")}
    </Button>
  );

  return (
    <SecurityRow
      icon={Fingerprint}
      title={t("title")}
      tip={<InfoTip content={t("info")} docs="team.passkeys" />}
      loading={loading}
      status={
        passkeys.length > 0 ? t("registered", { count: passkeys.length }) : null
      }
      description={
        only ? <PasskeyFacts passkey={only} /> : t("emptyDescription")
      }
      actions={
        <>
          {only && <PasskeyActions passkey={only} onDone={refresh} />}
          {loading ? (
            <Bone box>{addButton}</Bone>
          ) : blocked ? (
            <SimpleTooltip content={blocked}>
              <span>{addButton}</span>
            </SimpleTooltip>
          ) : (
            <AddPasskeyDialog
              trigger={addButton}
              panelUrl={panelUrl}
              rpId={rpId}
              needsCode={twoFactorEnabled && passkeyStanding !== "carrying"}
              open={addOpen}
              onOpenChange={onAddOpenChange}
            />
          )}
        </>
      }
    >
      {passkeys.length > 1 && (
        <ul className="mt-4 divide-y divide-border border-t border-border sm:ms-9">
          {passkeys.map((p) => {
            const KindIcon = KIND_ICON[p.kind];
            return (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3"
              >
                <KindIcon className="size-4 shrink-0 text-muted-foreground" />
                <p className="min-w-0 flex-1 basis-40 text-sm">
                  <PasskeyFacts passkey={p} />
                </p>
                <PasskeyActions passkey={p} onDone={refresh} />
              </li>
            );
          })}
        </ul>
      )}
    </SecurityRow>
  );
}

function PasskeyFacts({ passkey: p }: { passkey: PasskeyDTO }) {
  const t = useTranslations("security.passkeys");
  const f = useFormats();
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="truncate text-foreground">{p.name}</span>
      <span className="text-muted-foreground">
        {t(`kind.${p.kind}`)}
        {p.createdAt
          ? ` · ${t("added", { when: f.timeAgo(p.createdAt) })}`
          : ""}
      </span>
      {!p.usableHere && (
        <SimpleTooltip content={t("elsewhereHint")}>
          <Badge variant="secondary">{t("elsewhere")}</Badge>
        </SimpleTooltip>
      )}
    </span>
  );
}
