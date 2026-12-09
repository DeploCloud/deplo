"use client";

import * as React from "react";
import { Check, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { SimpleTooltip } from "@/components/ui/tooltip";
import type { HostInfo, Reading } from "./host-info";

/** The server's own clock, ticking from the last reading, and how far it is from Deplo's. */
export function HostClock({ reading }: { reading: Reading }) {
  const { info } = reading;
  const locale = useLocale();
  const [nowMs, setNowMs] = React.useState(reading.readAt);
  React.useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const hostNow = new Date(
    info.timeUnixMs + Math.max(0, nowMs - reading.readAt),
  );
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono tabular-nums">
        {partsIn(hostNow, info, locale, {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23",
        })}{" "}
        {formatOffset(info.utcOffsetMinutes)}
      </span>
      <SkewChip skewMs={info.timeUnixMs - info.controlPlaneTimeUnixMs} />
    </span>
  );
}

function SkewChip({ skewMs }: { skewMs: number }) {
  const t = useTranslations("servers.clock");
  const abs = Math.abs(skewMs);
  if (abs < 5_000)
    return (
      <Badge variant="muted" className="gap-1">
        <Check className="size-3" />
        {t("inSync")}
      </Badge>
    );
  const amount =
    abs < 90_000
      ? `${Math.round(abs / 1000)}s`
      : abs < 5_400_000
        ? `${Math.round(abs / 60_000)}m`
        : `${Math.round(abs / 3_600_000)}h`;
  const label = skewMs > 0 ? t("ahead", { amount }) : t("behind", { amount });
  return abs >= 60_000 ? (
    <SimpleTooltip content={t("skewTip")}>
      <span className="inline-flex">
        <Badge variant="destructive" className="gap-1">
          <TriangleAlert className="size-3" />
          {label}
        </Badge>
      </span>
    </SimpleTooltip>
  ) : (
    <Badge variant="muted">{label}</Badge>
  );
}

function partsIn(
  at: Date,
  info: Pick<HostInfo, "timezone" | "utcOffsetMinutes">,
  locale: string,
  opts: Intl.DateTimeFormatOptions,
): string {
  // Native on purpose: next-intl swallows an unknown zone, and the offset below is the fallback.
  if (info.timezone) {
    try {
      return at.toLocaleString(locale, { timeZone: info.timezone, ...opts });
    } catch {}
  }
  const shifted = new Date(at.getTime() + info.utcOffsetMinutes * 60_000);
  return shifted.toLocaleString(locale, { timeZone: "UTC", ...opts });
}

function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}
