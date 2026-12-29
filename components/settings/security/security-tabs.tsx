"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { KeyRound, MonitorSmartphone } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { InfoTip } from "@/components/ui/info-tip";
import { PasswordRow } from "./password-row";
import { TwoFactorRow } from "./two-factor-row";
import { PasskeysRow } from "./passkeys-row";
import { DevicesPanel } from "./devices-panel";
import { SecurityGraphic } from "./security-graphic";
import { cn } from "@/lib/utils";
import { Bone } from "@/components/ui/skeleton";
import type { PasskeyDTO } from "@/lib/data/account/passkeys";
import type { UserSessionDTO } from "@/lib/data/account/sessions";

const TABS = ["signin", "devices"] as const;
type TabId = (typeof TABS)[number];

export function SecurityTabs({
  twoFactorEnabled,
  requiredBy,
  passkeyStanding,
  passkeys,
  sessions,
  panelUrl,
  rpId,
  loading = false,
}: {
  loading?: boolean;
  twoFactorEnabled: boolean;
  requiredBy: string | null;
  passkeyStanding: "none" | "idle" | "carrying";
  passkeys: PasskeyDTO[];
  sessions: UserSessionDTO[];
  panelUrl: string | null;
  rpId: string | null;
}) {
  const t = useTranslations("security.tabs");
  const params = useSearchParams();
  const [wizard, setWizard] = React.useState(false);
  const [addPasskey, setAddPasskey] = React.useState(false);

  const requested = params.get("tab");
  const active: TabId = (TABS as readonly string[]).includes(requested ?? "")
    ? (requested as TabId)
    : "signin";

  function selectTab(tab: string) {
    const next = new URLSearchParams(params.toString());
    if (tab === "signin") next.delete("tab");
    else next.set("tab", tab);
    const s = next.toString();
    window.history.replaceState(
      null,
      "",
      s ? `?${s}` : window.location.pathname,
    );
  }

  return (
    <Tabs value={active} onValueChange={selectTab} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-border">
        <UnderlineTabsList>
          <UnderlineTabsTrigger value="signin">
            <KeyRound />
            {t("signin")}
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger value="devices">
            <MonitorSmartphone />
            {t("devices")}
          </UnderlineTabsTrigger>
        </UnderlineTabsList>
        <SignedInCount
          count={sessions.length}
          onOpen={() => selectTab("devices")}
          loading={loading}
        />
      </div>

      <TabsContent value="signin">
        <div className="mx-auto max-w-3xl pt-8 sm:pt-11">
          <Protection
            twoFactor={twoFactorEnabled}
            passkey={passkeys.length > 0}
            loading={loading}
          />
          <div className="mt-7 divide-y divide-border">
            <PasswordRow twoFactorEnabled={twoFactorEnabled} />
            <TwoFactorRow
              loading={loading}
              enabled={twoFactorEnabled}
              requiredBy={requiredBy}
              passkeyStanding={passkeyStanding}
              wizardOpen={wizard}
              onWizardOpenChange={setWizard}
            />
            <PasskeysRow
              loading={loading}
              passkeys={passkeys}
              panelUrl={panelUrl}
              rpId={rpId}
              twoFactorEnabled={twoFactorEnabled}
              passkeyStanding={passkeyStanding}
              addOpen={addPasskey}
              onAddOpenChange={setAddPasskey}
            />
          </div>
        </div>
      </TabsContent>

      <TabsContent value="devices">
        <DevicesPanel sessions={sessions} />
      </TabsContent>
    </Tabs>
  );
}

function SignedInCount({
  count,
  onOpen,
  loading,
}: {
  count: number;
  onOpen: () => void;
  loading: boolean;
}) {
  const t = useTranslations("security.tabs");
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "group inline-flex cursor-pointer items-center gap-1.5 pb-3 text-sm text-muted-foreground",
        "underline-offset-4 transition-colors hover:text-foreground hover:underline",
        "focus-visible:text-foreground focus-visible:underline focus-visible:outline-none",
      )}
    >
      <MonitorSmartphone className="size-4" />
      <Bone loading={loading}>
        {t("signedIn", { count: loading ? 1 : count })}
      </Bone>
    </button>
  );
}

function Protection({
  twoFactor,
  passkey,
  loading,
}: {
  twoFactor: boolean;
  passkey: boolean;
  loading: boolean;
}) {
  const t = useTranslations("security.hero");
  const level =
    twoFactor && passkey ? "strong" : twoFactor || passkey ? "good" : "weak";
  const blurb = level === "good" ? (twoFactor ? "app" : "passkey") : level;
  return (
    <div className="flex flex-col items-center text-center">
      <SecurityGraphic
        twoFactor={twoFactor}
        passkey={passkey}
        className="h-auto w-full max-w-[600px]"
      />
      <h2 className="mt-6 flex items-center gap-2 text-xl font-semibold tracking-tight text-balance sm:text-2xl">
        <Bone loading={loading}>{t(`headline.${level}`)}</Bone>
        <InfoTip content={t("info")} docs="team.security" />
      </h2>
      <p className="mt-1.5 text-sm text-balance text-muted-foreground">
        <Bone loading={loading}>{t(`blurb.${blurb}`)}</Bone>
      </p>
    </div>
  );
}
