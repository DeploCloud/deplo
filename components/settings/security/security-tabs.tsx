"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  ChevronRight,
  Fingerprint,
  KeyRound,
  MonitorSmartphone,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { PasswordCard } from "./password-card";
import { TwoFactorCard } from "./two-factor-card";
import { PasskeysCard, passkeyBlockedReason } from "./passkeys-card";
import { DevicesPanel } from "./devices-panel";
import { SecurityGraphic, type SecurityLevel } from "./security-graphic";
import { cn } from "@/lib/utils";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import type { PasskeyDTO } from "@/lib/data/passkeys";
import type { UserSessionDTO } from "@/lib/data/sessions";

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
        <div className="grid gap-4 lg:grid-cols-2">
          <SecurityHero
            twoFactorEnabled={twoFactorEnabled}
            passkeys={passkeys.length}
            passkeysBlocked={passkeyBlockedReason(panelUrl, rpId) !== null}
            passkeyFirst={passkeyStanding === "idle"}
            onTurnOnTwoFactor={() => setWizard(true)}
            onAddPasskey={() => setAddPasskey(true)}
            onReviewDevices={() => selectTab("devices")}
            loading={loading}
          />
          <PasswordCard twoFactorEnabled={twoFactorEnabled} />
          <TwoFactorCard
            loading={loading}
            enabled={twoFactorEnabled}
            requiredBy={requiredBy}
            passkeyStanding={passkeyStanding}
            wizardOpen={wizard}
            onWizardOpenChange={setWizard}
          />
          <PasskeysCard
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

// The key also names the step's copy under security.hero.next.
function nextStep(args: {
  twoFactorEnabled: boolean;
  passkeys: number;
  passkeysBlocked: boolean;
  passkeyFirst: boolean;
}) {
  if (!args.twoFactorEnabled && !args.passkeyFirst)
    return { key: "twoFactor" as const, icon: ShieldCheck };
  if (args.passkeys === 0 && !args.passkeysBlocked)
    return { key: "passkey" as const, icon: Fingerprint };
  return { key: "devices" as const, icon: MonitorSmartphone };
}

function SecurityHero({
  twoFactorEnabled,
  passkeys,
  passkeysBlocked,
  passkeyFirst,
  onTurnOnTwoFactor,
  onAddPasskey,
  onReviewDevices,
  loading,
}: {
  loading: boolean;
  twoFactorEnabled: boolean;
  passkeys: number;
  passkeysBlocked: boolean;
  passkeyFirst: boolean;
  onTurnOnTwoFactor: () => void;
  onAddPasskey: () => void;
  onReviewDevices: () => void;
}) {
  const t = useTranslations("security.hero");
  const factors = (twoFactorEnabled ? 1 : 0) + (passkeys > 0 ? 1 : 0);
  const level: SecurityLevel =
    factors === 2 ? "strong" : factors === 1 ? "good" : "weak";
  const headline = t(`headline.${level}`);
  const blurb =
    level === "strong"
      ? t("blurb.strong")
      : twoFactorEnabled
        ? t("blurb.app")
        : passkeys > 0
          ? t("blurb.passkey")
          : t("blurb.weak");

  const step = nextStep({
    twoFactorEnabled,
    passkeys,
    passkeysBlocked,
    passkeyFirst,
  });
  const act =
    step.key === "twoFactor"
      ? onTurnOnTwoFactor
      : step.key === "passkey"
        ? onAddPasskey
        : onReviewDevices;

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip content={t("info")} docs="team.security" />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <div className="flex min-h-0 flex-1 items-center justify-center py-2">
          <Bone box loading={loading}>
            <SecurityGraphic level={level} className="max-h-20" />
          </Bone>
        </div>
        <div>
          <p className="text-sm font-medium">
            <Bone loading={loading}>{headline}</Bone>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            <Bone loading={loading}>{blurb}</Bone>
          </p>
        </div>
        <button
          type="button"
          onClick={act}
          className="group mt-auto flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border p-3 text-left transition-colors hover:border-foreground/20 hover:bg-accent"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary">
            {loading ? (
              <Skeleton className="size-4" />
            ) : (
              <step.icon className="size-4 text-muted-foreground" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">
              <Bone loading={loading}>{t(`next.${step.key}.label`)}</Bone>
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              <Bone loading={loading}>{t(`next.${step.key}.hint`)}</Bone>
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </CardContent>
    </Card>
  );
}
