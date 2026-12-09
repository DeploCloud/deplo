"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Cloud, Fingerprint, Pencil, Plus, Trash2, Usb } from "lucide-react";
import { useTranslations } from "next-intl";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { InfoTip, FieldLabel } from "@/components/ui/info-tip";
import { Label } from "@/components/ui/label";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EmptyState } from "@/components/shared/empty-state";
import { Bone } from "@/components/ui/skeleton";
import { RowActions } from "@/components/shared/row-actions";
import { gqlAction } from "@/lib/graphql-client";
import { describeUserAgent } from "@/lib/user-agent";
import {
  createPasskeyCredential,
  passkeyError,
  passkeysSupported,
} from "@/lib/passkey-client";
import type { PasskeyDTO, PasskeyKind } from "@/lib/data/passkeys";
import { NoPasskeysArt } from "@/components/art/settings";
import { useFormats } from "@/lib/i18n/format";

const START = /* GraphQL */ `
  mutation StartPasskeyRegistration($password: String!, $code: String) {
    startPasskeyRegistration(password: $password, code: $code)
  }
`;

const FINISH = /* GraphQL */ `
  mutation FinishPasskeyRegistration($response: JSON!, $name: String!) {
    finishPasskeyRegistration(response: $response, name: $name) {
      id
    }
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
export function passkeyBlockedReason(
  panelUrl: string | null,
  rpId: string | null,
): "noAddress" | "noHttps" | null {
  if (!panelUrl) return "noAddress";
  if (!rpId) return "noHttps";
  return null;
}

export function PasskeysCard({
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
  const f = useFormats();
  const router = useRouter();
  const blockedKey =
    passkeyBlockedReason(panelUrl, rpId) ??
    (!twoFactorEnabled && passkeyStanding === "idle" ? "passkeySession" : null);
  const blocked =
    blockedKey && t(`blocked.${blockedKey}`, { url: panelUrl ?? "" });

  const addButton = (
    <Button size="sm" disabled={blocked !== null}>
      <Plus className="size-4" />
      {t("add")}
    </Button>
  );

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip content={t("info")} docs="team.passkeys" />
        </CardTitle>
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
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        {passkeys.length === 0 ? (
          <Bone box loading={loading} className="w-full flex-1 rounded-xl">
            <EmptyState
              className={loading ? "w-full flex-1 py-10" : "flex-1 py-10"}
              graphic={<NoPasskeysArt />}
              title={t("emptyTitle")}
              docs="team.passkeys"
              description={t("emptyDescription")}
            />
          </Bone>
        ) : (
          <ul className="space-y-2">
            {passkeys.map((p) => {
              const KindIcon = KIND_ICON[p.kind];
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border p-3"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary">
                    <KindIcon className="size-4 text-muted-foreground" />
                  </span>
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {p.name}
                      </span>
                      {!p.usableHere && (
                        <SimpleTooltip content={t("elsewhereHint")}>
                          <Badge variant="secondary">{t("elsewhere")}</Badge>
                        </SimpleTooltip>
                      )}
                    </p>
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {t(`kind.${p.kind}`)}
                      {p.createdAt
                        ? ` · ${t("added", { when: f.timeAgo(p.createdAt) })}`
                        : ""}
                    </p>
                  </div>
                  <PasskeyActions passkey={p} onDone={() => router.refresh()} />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function AddPasskeyDialog({
  trigger,
  panelUrl,
  rpId,
  needsCode,
  open,
  onOpenChange: setOpen,
}: {
  trigger: React.ReactNode;
  panelUrl: string | null;
  rpId: string | null;
  needsCode: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("security.passkeys");
  const t2 = useTranslations("security.twoFactor");
  const tp = useTranslations("security.passkeyError");
  const router = useRouter();
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");

  function onOpenChange(next: boolean) {
    if (next) setName(describeUserAgent(navigator.userAgent).label);
    else {
      setPassword("");
      setCode("");
    }
    setOpen(next);
  }

  async function add() {
    if (rpId && window.location.hostname !== rpId)
      return {
        ok: false as const,
        error: t("wrongHost", {
          url: panelUrl ?? "",
          host: window.location.host,
        }),
      };
    if (!passkeysSupported())
      return { ok: false as const, error: t("unsupported") };
    const options = await gqlAction<
      { startPasskeyRegistration: unknown },
      unknown
    >(
      START,
      { password, code: needsCode ? code : null },
      (d) => d.startPasskeyRegistration,
    );
    if (!options.ok) return options;
    let response: unknown;
    try {
      response = await createPasskeyCredential(options.data);
    } catch (e) {
      return { ok: false as const, error: passkeyError(tp, e, panelUrl) };
    }
    const saved = await gqlAction(FINISH, { response, name });
    if (!saved.ok) return saved;
    toast.success(t("addedToast"));
    router.refresh();
    return { ok: true as const };
  }

  return (
    <ConfirmAction
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      title={t("add")}
      description={t("addDescription")}
      confirmLabel={t("add")}
      variant="default"
      confirmDisabled={!password || !name.trim() || (needsCode && !code.trim())}
      extra={
        <>
          <div className="space-y-2">
            <Label htmlFor="passkey-password">{t("currentPassword")}</Label>
            <RevealInput
              id="passkey-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
            />
          </div>
          {needsCode && (
            <div className="space-y-2">
              <Label htmlFor="passkey-code">{t2("codePlaceholder")}</Label>
              <Input
                id="passkey-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
                className="font-mono"
              />
            </div>
          )}
          <div className="space-y-2">
            <FieldLabel
              htmlFor="passkey-name"
              info={t("nameInfo")}
              docs="team.passkeys"
            >
              {t("name")}
            </FieldLabel>
            <Input
              id="passkey-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={64}
            />
          </div>
        </>
      }
      onConfirm={add}
    />
  );
}

function PasskeyActions({
  passkey,
  onDone,
}: {
  passkey: PasskeyDTO;
  onDone: () => void;
}) {
  const t = useTranslations("security.passkeys");
  const [dialog, setDialog] = React.useState<"rename" | "remove" | null>(null);
  const opener = (which: "rename" | "remove") => (next: boolean) =>
    setDialog(next ? which : null);
  return (
    <RowActions
      title={passkey.name}
      actions={[
        {
          label: t("rename"),
          icon: Pencil,
          onSelect: () => setDialog("rename"),
        },
        {
          label: t("remove"),
          icon: Trash2,
          destructive: true,
          onSelect: () => setDialog("remove"),
        },
      ]}
    >
      <span className="ml-auto flex shrink-0 gap-1">
        <RenamePasskey
          passkey={passkey}
          onDone={onDone}
          open={dialog === "rename"}
          onOpenChange={opener("rename")}
        />
        <DeletePasskey
          passkey={passkey}
          onDone={onDone}
          open={dialog === "remove"}
          onOpenChange={opener("remove")}
        />
      </span>
    </RowActions>
  );
}

function RenamePasskey({
  passkey,
  onDone,
  open,
  onOpenChange,
}: {
  passkey: PasskeyDTO;
  onDone: () => void;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const t = useTranslations("security.passkeys");
  const [name, setName] = React.useState(passkey.name);
  const [wasOpen, setWasOpen] = React.useState(open);
  // Opened from the button or the kebab, the field starts from the saved name.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setName(passkey.name);
  }

  return (
    <ConfirmAction
      trigger={
        <Button variant="ghost" size="sm">
          {t("rename")}
        </Button>
      }
      open={open}
      onOpenChange={onOpenChange}
      title={t("renameTitle", { name: passkey.name })}
      description={t("renameDescription")}
      confirmLabel={t("rename")}
      variant="default"
      confirmDisabled={!name.trim()}
      successMessage={t("renamed")}
      extra={
        <div className="space-y-2">
          <Label htmlFor={`passkey-rename-${passkey.id}`}>{t("name")}</Label>
          <Input
            id={`passkey-rename-${passkey.id}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={64}
            autoFocus
          />
        </div>
      }
      onConfirm={async () => {
        const res = await gqlAction(
          `mutation ($id: ID!, $name: String!) { renamePasskey(id: $id, name: $name) }`,
          { id: passkey.id, name },
        );
        if (res.ok) onDone();
        return res;
      }}
    />
  );
}

function DeletePasskey({
  passkey,
  onDone,
  open,
  onOpenChange,
}: {
  passkey: PasskeyDTO;
  onDone: () => void;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const t = useTranslations("security.passkeys");
  const [password, setPassword] = React.useState("");

  return (
    <ConfirmAction
      trigger={
        <Button variant="ghost" size="sm">
          {t("remove")}
        </Button>
      }
      open={open}
      onOpenChange={(next) => {
        if (!next) setPassword("");
        onOpenChange(next);
      }}
      title={t("removeTitle")}
      description={t("removeDescription", { name: passkey.name })}
      confirmLabel={t("remove")}
      variant="destructive"
      confirmDisabled={!password}
      successMessage={t("removed")}
      extra={
        <div className="space-y-2">
          <Label htmlFor={`passkey-delete-${passkey.id}`}>
            {t("currentPassword")}
          </Label>
          <RevealInput
            id={`passkey-delete-${passkey.id}`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
          />
        </div>
      }
      onConfirm={async () => {
        const res = await gqlAction(
          `mutation ($id: ID!, $password: String!) { deletePasskey(id: $id, password: $password) }`,
          { id: passkey.id, password },
        );
        if (res.ok) onDone();
        return res;
      }}
    />
  );
}
