"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { FieldLabel } from "@/components/ui/info-tip";
import { Label } from "@/components/ui/label";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import { describeUserAgent } from "@/lib/auth/user-agent";
import {
  createPasskeyCredential,
  passkeyError,
  passkeysSupported,
} from "@/lib/auth/passkey-client";
import { START } from "./passkeys-row";
import { deviceName } from "./devices-panel";

const FINISH = /* GraphQL */ `
  mutation FinishPasskeyRegistration($response: JSON!, $name: String!) {
    finishPasskeyRegistration(response: $response, name: $name) {
      id
    }
  }
`;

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
  const td = useTranslations("security.devices");
  const router = useRouter();
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");

  const [wasOpen, setWasOpen] = React.useState(false);
  // Opened from its button, a menu or the lock screen, it starts from this device's name.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setName(deviceName(td, describeUserAgent(navigator.userAgent)));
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
