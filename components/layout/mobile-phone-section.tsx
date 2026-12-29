"use client";

import * as React from "react";
import { toast } from "sonner";
import { Bell, Download, Share, SquarePlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  pushStoreKey,
  useRegisterPush,
} from "@/components/settings/register-push";
import { DEFAULT_ALERTS } from "@/lib/alerts";
import { gqlAction } from "@/lib/graphql-client";
import {
  isInstalled,
  isIos,
  promptInstall,
  pushSupported,
  useInstallState,
} from "./pwa";
import type { TeamIdentity } from "@/lib/types/team";

type Channel = "ON" | "OFF" | "NONE";

// "This phone" in the More panel: install Deplo, and get the active team's alerts here.
export function PhoneRows({
  team,
  canManageAlerts,
  Row,
}: {
  team: TeamIdentity;
  canManageAlerts: boolean;
  Row: (p: {
    icon: React.ComponentType<{ className?: string }>;
    title: string;
    sub?: string;
    /** `sub` says why this is not on, not just whose it is. */
    note?: boolean;
    trail?: React.ReactNode;
    onClick?: () => void;
  }) => React.ReactNode;
}) {
  const t = useTranslations("shell.phone");
  const install = useInstallState();
  const [iosOpen, setIosOpen] = React.useState(false);
  return (
    <>
      {(install === "prompt" || install === "ios") && (
        <Row
          icon={Download}
          title={t("install")}
          sub={t("installHint")}
          onClick={() =>
            install === "prompt" ? void promptInstall() : setIosOpen(true)
          }
        />
      )}
      <PushRow team={team} canManageAlerts={canManageAlerts} Row={Row} />
      <IosInstallDialog open={iosOpen} onOpenChange={setIosOpen} />
    </>
  );
}

const noSubscription = () => () => {};

/** Alerts on this one device: the More panel on a phone, beside the push channel in Settings. */
export function PushRow({
  team,
  canManageAlerts,
  Row,
}: {
  team: TeamIdentity;
  canManageAlerts: boolean;
  Row: Parameters<typeof PhoneRows>[0]["Row"];
}) {
  const t = useTranslations("shell.phone");
  const registerPush = useRegisterPush();
  const storeKey = pushStoreKey(team.id);
  const [info, setInfo] = React.useState<{ channel: Channel; key: string }>();
  const [failed, setFailed] = React.useState<string | null>(null);
  const [on, setOn] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  // Null until the browser has answered: the server cannot tell.
  const supported = React.useSyncExternalStore<boolean | null>(
    noSubscription,
    pushSupported,
    () => null,
  );

  React.useEffect(() => {
    let alive = true;
    void gqlAction<{ teamPushChannel: Channel; webPushPublicKey: string }>(
      `{ teamPushChannel webPushPublicKey }`,
    ).then((res) => {
      if (!alive) return;
      if (!res.ok) setFailed(res.error);
      else if (res.data)
        setInfo({
          channel: res.data.teamPushChannel,
          key: res.data.webPushPublicKey,
        });
    });
    if (pushSupported())
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.pushManager.getSubscription())
        .then((sub) => {
          if (!alive) return;
          setOn(
            Boolean(sub) &&
              Notification.permission === "granted" &&
              localStorage.getItem(storeKey) === sub?.endpoint,
          );
        });
    return () => {
      alive = false;
    };
  }, [storeKey]);

  async function toggle(next: boolean) {
    if (!info) return;
    setBusy(true);
    try {
      if (next) {
        const endpoint = await registerPush(info.key);
        if (!endpoint) return;
        if (info.channel === "NONE") {
          const res = await gqlAction(
            `mutation($input: NotificationChannelInput!) { saveNotificationChannel(input: $input) { id } }`,
            {
              input: {
                kind: "push",
                enabled: true,
                alerts: [...DEFAULT_ALERTS],
              },
            },
          );
          if (!res.ok) return void toast.error(res.error);
          setInfo({ ...info, channel: "ON" });
        }
        localStorage.setItem(storeKey, endpoint);
        setOn(true);
        toast.success(t("alertsOn", { team: team.name }));
      } else {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          const res = await gqlAction(
            `mutation($endpoint: String!) { unsubscribeWebPush(endpoint: $endpoint) }`,
            { endpoint: sub.endpoint },
          );
          if (!res.ok) return void toast.error(res.error);
        }
        localStorage.removeItem(storeKey);
        setOn(false);
      }
    } finally {
      setBusy(false);
    }
  }

  const whose = t("forTeam", { team: team.name });
  let sub = whose;
  let usable = Boolean(info) && supported === true;
  if (supported === false) {
    sub = isIos() && !isInstalled() ? t("installFirst") : t("unsupported");
  } else if (failed) {
    sub = failed;
  } else if (info && info.channel !== "ON" && !on) {
    if (!canManageAlerts) {
      sub = t("askAdmin");
      usable = false;
    } else if (info.channel === "OFF") {
      sub = t("turnedOff");
      usable = false;
    }
  }

  return (
    <Row
      icon={Bell}
      title={t("notifications")}
      sub={sub}
      note={sub !== whose}
      trail={
        <Switch
          checked={on}
          disabled={!usable || busy}
          onCheckedChange={(v) => void toggle(v)}
          aria-label={t("notifications")}
        />
      }
    />
  );
}

function IosInstallDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("shell.phone");
  const tc = useTranslations("common");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("install")}</DialogTitle>
          <DialogDescription>
            {t.rich("iosDescription", {
              strong: (c) => <strong>{c}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>
        <ol className="flex flex-col gap-3 text-[15px]">
          <Step n={1}>
            {t.rich("iosShare", {
              icon: () => <Share className="inline size-[18px] align-[-3px]" />,
            })}
          </Step>
          <Step n={2}>
            {t.rich("iosAdd", {
              icon: () => (
                <SquarePlus className="inline size-[18px] align-[-3px]" />
              ),
            })}
          </Step>
          <Step n={3}>{t("iosOpen")}</Step>
        </ol>
        <DialogFooter>
          <DialogClose asChild>
            <Button>{tc("done")}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-sm font-medium">
        {n}
      </span>
      <span className="pt-0.5">{children}</span>
    </li>
  );
}
