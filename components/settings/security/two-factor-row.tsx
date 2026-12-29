"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { InfoTip } from "@/components/ui/info-tip";
import { DisabledTip } from "@/components/ui/tooltip";
import { Bone } from "@/components/ui/skeleton";
import { Collapse } from "@/components/shared/collapse";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { SecurityRow } from "./security-row";
import { TwoFactorWizard } from "./two-factor-wizard";
import { copyText } from "@/lib/clipboard";
import { gqlAction } from "@/lib/graphql-client";

const DISABLE = /* GraphQL */ `
  mutation DisableTwoFactor($password: String!, $code: String!) {
    disableTwoFactor(password: $password, code: $code)
  }
`;

const REGENERATE = /* GraphQL */ `
  mutation RegenerateRecoveryCodes($password: String!, $code: String!) {
    regenerateRecoveryCodes(password: $password, code: $code)
  }
`;

export function TwoFactorRow({
  enabled,
  requiredBy,
  passkeyStanding = "none",
  wizardOpen,
  onWizardOpenChange,
  loading = false,
}: {
  loading?: boolean;
  enabled: boolean;
  requiredBy?: string | null;
  passkeyStanding?: "none" | "idle" | "carrying";
  wizardOpen: boolean;
  onWizardOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("security.twoFactor");
  const tc = useTranslations("common");
  const router = useRouter();
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [codes, setCodes] = React.useState<string[] | null>(null);

  function clearFields() {
    setPassword("");
    setCode("");
  }

  async function disable() {
    const res = await gqlAction(DISABLE, { password, code });
    if (!res.ok) return res;
    clearFields();
    router.refresh();
    return res;
  }

  async function regenerate() {
    const res = await gqlAction<
      { regenerateRecoveryCodes: string[] },
      string[]
    >(REGENERATE, { password, code }, (d) => d.regenerateRecoveryCodes);
    if (!res.ok) return res;
    clearFields();
    setCodes(res.data ?? []);
    return res;
  }

  const stepUpFields = (
    <div className="space-y-2">
      <RevealInput
        autoComplete="current-password"
        placeholder={t("currentPassword")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <Input
        autoComplete="one-time-code"
        inputMode="text"
        placeholder={t("codePlaceholder")}
        className="font-mono"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
    </div>
  );

  return (
    <SecurityRow
      icon={ShieldCheck}
      title={t("title")}
      tip={<InfoTip content={t("info")} docs="team.twoFactor" />}
      status={loading ? null : enabled ? t("on") : null}
      loading={loading}
      description={
        enabled
          ? t("enabledHint")
          : passkeyStanding === "carrying"
            ? t("passkeyCarrying")
            : passkeyStanding === "idle"
              ? t("passkeyIdle")
              : t("passwordOnly")
      }
      actions={
        enabled ? (
          <>
            <ConfirmAction
              onOpenChange={clearFields}
              trigger={
                <Button variant="outline" size="sm">
                  {t("newCodes")}
                </Button>
              }
              title={t("newCodesTitle")}
              description={t("newCodesBody")}
              confirmLabel={t("generate")}
              onConfirm={regenerate}
              confirmDisabled={!password || !code.trim()}
              extra={stepUpFields}
            />
            <ConfirmAction
              onOpenChange={clearFields}
              trigger={
                <Button variant="outline" size="sm" disabled={!!requiredBy}>
                  {t("turnOff")}
                </Button>
              }
              title={t("turnOffTitle")}
              description={
                requiredBy
                  ? t("requiredBy", { team: requiredBy })
                  : t("turnOffBody")
              }
              confirmLabel={t("turnOff")}
              variant="destructive"
              onConfirm={disable}
              confirmDisabled={!password || !code.trim() || !!requiredBy}
              extra={requiredBy ? undefined : stepUpFields}
            />
          </>
        ) : (
          <Bone box loading={loading}>
            <DisabledTip
              content={passkeyStanding === "idle" && t("passkeyFirst")}
            >
              <Button
                size="sm"
                disabled={passkeyStanding === "idle"}
                onClick={() => onWizardOpenChange(true)}
              >
                {t("turnOn")}
              </Button>
            </DisabledTip>
          </Bone>
        )
      }
    >
      <Collapse open={codes !== null} className="pt-5 sm:ps-9">
        {codes && (
          <div className="space-y-2 rounded-xl border border-border bg-surface p-4">
            <p className="text-sm font-medium">{t("codesTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("codesHint")}</p>
            <ul className="grid grid-cols-2 gap-2 pt-1 font-mono text-xs">
              {codes.map((c) => (
                <li key={c} className="text-center">
                  {c}
                </li>
              ))}
            </ul>
            <div className="flex gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (!(await copyText(codes.join("\n")))) return;
                  toast.success(t("codesCopied"));
                }}
              >
                {tc("copy")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCodes(null)}>
                {t("saved")}
              </Button>
            </div>
          </div>
        )}
      </Collapse>

      <TwoFactorWizard open={wizardOpen} onOpenChange={onWizardOpenChange} />
    </SecurityRow>
  );
}
