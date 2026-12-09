"use client";

import * as React from "react";
import { CircleHelp } from "lucide-react";
import { useTranslations, type createTranslator } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { StatusDot } from "@/components/shared/status-badge";
import { SimpleTooltip } from "@/components/ui/tooltip";
import type { ServerStatus } from "@/lib/types/server";
import type { Messages } from "@/lib/i18n/catalog";
import {
  isObservationFresh,
  useServerHealth,
  type ServerHealthState,
} from "./server-health-provider";
import { useFormats, type Formats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

type HealthWords = ReturnType<
  typeof createTranslator<Messages, "servers.health">
>;

const VARIANTS: Record<
  ServerStatus,
  "success" | "warning" | "destructive" | "muted"
> = {
  online: "success",
  warning: "warning",
  error: "destructive",
  offline: "destructive",
  provisioning: "warning",
};

/** A fresh observation's tooltip. Every offline server says what to check, and only that: `offlineAdvice`, from the page. */
export function healthTip(
  t: HealthWords,
  f: Formats,
  state: ServerHealthState,
  offlineAdvice?: string,
): string {
  const message =
    state.status === "offline"
      ? (offlineAdvice ?? t("offlineAdvice"))
      : state.message;
  return [message, t("checked", { ago: f.timeAgo(state.checkedAt!) })]
    .filter(Boolean)
    .join(" · ");
}

export function ServerHealthChip({
  serverId,
  fallback,
  offlineAdvice,
}: {
  serverId: string;
  fallback: ServerHealthState;
  offlineAdvice?: string;
}) {
  const t = useTranslations("servers.health");
  const f = useFormats();
  const { health, isChecking, now } = useServerHealth();
  const state = health(serverId) ?? fallback;
  const checking = isChecking(serverId);

  if (state.status === "provisioning") {
    return (
      <SimpleTooltip content={t("provisioningTip")}>
        <Badge variant="warning" className="gap-1.5">
          <StatusDot status="provisioning" />
          {t("labels.provisioning")}
        </Badge>
      </SimpleTooltip>
    );
  }

  if (!isObservationFresh(state.checkedAt, now)) {
    const tip = checking
      ? t("checkingTip")
      : state.checkedAt
        ? t("staleTip", { ago: f.timeAgo(state.checkedAt) })
        : t("neverTip");
    return (
      <SimpleTooltip content={tip}>
        <Badge variant="muted" className="gap-1.5">
          {checking ? (
            <Spinner className="size-3" />
          ) : (
            <CircleHelp className="size-3" />
          )}
          {checking ? t("checking") : t("unknown")}
        </Badge>
      </SimpleTooltip>
    );
  }

  const tip = healthTip(t, f, state, offlineAdvice);

  // Online is the resting state: a chip that says "Online" next to a green dot says it twice.
  if (state.status === "online")
    return (
      <SimpleTooltip content={`${t("labels.online")} · ${tip}`}>
        <span
          role="img"
          aria-label={t("labels.online")}
          className="flex items-center"
        >
          {checking ? (
            <Spinner className="size-3" />
          ) : (
            <StatusDot status="online" />
          )}
        </span>
      </SimpleTooltip>
    );

  return (
    <SimpleTooltip content={tip}>
      <Badge variant={VARIANTS[state.status]} className="gap-1.5">
        {checking ? (
          <Spinner className="size-3" />
        ) : (
          <StatusDot status={state.status} />
        )}
        {t(`labels.${state.status}`)}
      </Badge>
    </SimpleTooltip>
  );
}
