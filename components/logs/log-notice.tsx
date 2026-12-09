"use client";

import * as React from "react";
import { CircleAlert } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

export interface LogNotice {
  tone: "error" | "warn" | "muted";
  icon: typeof CircleAlert;
  /** The icon turns slowly: something is still going round. */
  turning?: boolean;
  short: string;
  title: string;
  body: string;
  action?: React.ReactNode;
}

const TONE: Record<LogNotice["tone"], string> = {
  error: "border-destructive/40 bg-destructive-wash-strong text-destructive",
  warn: "border-[var(--warning)]/40 bg-[var(--warning)]/10 text-[var(--warning)]",
  muted: "border-border bg-surface-strong text-muted-foreground",
};

export function LogNoticeChip({
  notice,
  className,
}: {
  notice: LogNotice | null;
  className?: string;
}) {
  if (!notice) return null;
  const Icon = notice.icon;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={notice.title}
          className={cn(
            "flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors hover:brightness-110",
            "focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-background focus:outline-none",
            TONE[notice.tone],
            className,
          )}
        >
          {notice.turning ? (
            <Spinner icon={Icon} duration={3} className="size-3.5 shrink-0" />
          ) : (
            <Icon className="size-3.5 shrink-0" />
          )}
          <span className="max-w-45 truncate">{notice.short}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-1 text-sm">
        <p className="font-medium">{notice.title}</p>
        <p className="text-muted-foreground">{notice.body}</p>
        {notice.action ? <div className="pt-2">{notice.action}</div> : null}
      </PopoverContent>
    </Popover>
  );
}
