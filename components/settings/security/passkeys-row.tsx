"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Cloud, Fingerprint, Pencil, Plus, Trash2, Usb } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { InfoTip, FieldLabel } from "@/components/ui/info-tip";
import { Label } from "@/components/ui/label";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Bone } from "@/components/ui/skeleton";
import { RowActions } from "@/components/shared/row-actions";
import { gqlAction } from "@/lib/graphql-client";
import { describeUserAgent } from "@/lib/auth/user-agent";
import {
  createPasskeyCredential,
  passkeyError,
  passkeysSupported,
} from "@/lib/auth/passkey-client";
import type { PasskeyDTO, PasskeyKind } from "@/lib/data/passkeys";
import { useFormats } from "@/lib/i18n/format";
import { SecurityRow } from "./security-row";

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
    <Button size="sm" disabled={blocked !== null}>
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

export function AddPasskeyDialog({
  trigger,
  panelUrl,
  rpId,
  needsCode,
  open,
  onOpenChange: setOpen,
}: {
  trigger?: React.ReactNode;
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

  const [wasOpen, setWasOpen] = React.useState(false);
  // Opened from its button, a menu or the lock screen, it starts from this device's name.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setName(describeUserAgent(navigator.userAgent).label);
    setPassword("");
    setCode("");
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
      onOpenChange={setOpen}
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
      <span className="flex shrink-0 gap-2">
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
        <Button variant="outline" size="sm">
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
        <Button variant="outline" size="sm">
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
