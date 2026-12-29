"use client";

import * as React from "react";
import { Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { RowActions } from "@/components/shared/row-actions";
import { gqlAction } from "@/lib/graphql-client";
import type { PasskeyDTO } from "@/lib/data/account/passkeys";

export function PasskeyActions({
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
