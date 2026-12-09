"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { MigrationConsole } from "./migration-console";
import { runOutcome } from "./steps";
import type { ImportRun } from "./types";
import { SourceMark } from "./sources";
import { useHydrated } from "@/components/shared/use-hydrated";
import type { Formatter } from "@/lib/i18n/format";

function day(format: Formatter, iso: string): string {
  const d = new Date(iso);
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return format.dateTime(d, {
    month: "short",
    day: "numeric",
    year: thisYear ? undefined : "numeric",
  });
}

export function MigrationsHistory({ runs }: { runs: ImportRun[] }) {
  const t = useTranslations("migrations.steps");
  const format = useFormatter();
  const [open, setOpen] = React.useState<ImportRun | null>(null);
  // The viewer's year and zone, not the server's.
  const hydrated = useHydrated();
  const when = (iso: string) => (hydrated ? day(format, iso) : "");
  return (
    <>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {runs.map((r) => {
          const outcome = runOutcome(t, r);
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => setOpen(r)}
              className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-sm hover:bg-accent md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_4.5rem_6.5rem_1rem]"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium">
                <SourceMark kind={r.platform} />
                <span className="truncate">{r.orgName ?? r.sourceUrl}</span>
              </span>
              <span className="hidden min-w-0 items-center gap-1.5 text-muted-foreground md:flex">
                <TeamAvatar
                  name={r.teamName}
                  avatarUrl={r.teamAvatarUrl}
                  size="xs"
                />
                <span className="truncate">{r.teamName}</span>
              </span>
              <span className="hidden text-muted-foreground tabular-nums md:block">
                {when(r.startedAt)}
              </span>
              <span className="flex justify-end max-md:row-span-2">
                <Badge variant={outcome.variant}>{outcome.label}</Badge>
              </span>
              <ChevronRight className="size-4 text-muted-foreground max-md:row-span-2" />
              <span className="truncate pl-6 text-xs text-muted-foreground md:hidden">
                {r.teamName} · {when(r.startedAt)}
              </span>
            </button>
          );
        })}
      </div>

      <MigrationConsole
        runs={open ? [{ id: open.id, teamId: open.teamId }] : []}
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        live={open?.status === "running"}
      />
    </>
  );
}
