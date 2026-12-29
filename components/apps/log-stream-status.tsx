"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Pulse } from "@/components/motion/pulse";

export type Status = "connecting" | "live" | "reattaching" | "ended" | "error";

export function StreamStatus({ status }: { status: Status }) {
  const t = useTranslations("app.logs.stream");
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-[11px]",
        status === "live"
          ? "text-[var(--success)]"
          : status === "error"
            ? "text-destructive"
            : status === "reattaching"
              ? "text-[var(--warning)]"
              : "text-muted-foreground",
      )}
    >
      <Pulse active={status === "live" || status === "reattaching"}>
        <span
          className={cn(
            "size-1.5 rounded-full",
            status === "live"
              ? "bg-[var(--success)]"
              : status === "error"
                ? "bg-destructive"
                : status === "reattaching"
                  ? "bg-[var(--warning)]"
                  : "bg-ring",
          )}
        />
      </Pulse>
      {t(status)}
    </span>
  );
}
