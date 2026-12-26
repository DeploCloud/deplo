"use client";

import { Bone } from "@/components/ui/skeleton";
import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import {
  Boxes,
  Database,
  ExternalLink,
  Folder,
  FolderTree,
} from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { AppLogo } from "@/components/shared/project-logo";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { StatusDot } from "@/components/shared/status-badge";
import { Combobox } from "@/components/shared/combobox";
import { TintedMark } from "@/components/shared/tinted-mark";
import {
  LOG_TARGET_COOKIE,
  logTargetHref,
  logTargetOverviewHref,
  logTreeMatches,
  type LogTarget,
  type LogTreeRow,
} from "@/components/logs/log-target";
import { titleClass } from "@/components/shared/page-header";
import { cn } from "@/lib/utils";
import { LogsGraphic } from "@/components/apps/logs-graphic";
import { LogSourcesEmptyArt } from "@/components/art/apps";

function TargetMark({ target, size }: { target: LogTarget; size: number }) {
  return target.kind === "database" ? (
    <DatabaseLogo
      type={target.type ?? "postgres"}
      logo={target.logo}
      size={size}
    />
  ) : (
    <AppLogo logo={target.logo} size={size} />
  );
}

const INDENT = 14;

const HEADING_ICON = {
  project: FolderTree,
  environment: Boxes,
  folder: Folder,
  section: Database,
} as const;

function TreeRowContent({ row }: { row: LogTreeRow }) {
  if (row.target) {
    return (
      <span
        className="flex items-center gap-2"
        style={{ paddingLeft: row.depth * INDENT }}
      >
        <TargetMark target={row.target} size={20} />
        <span className="min-w-0 flex-1 truncate text-sm">{row.name}</span>
        <StatusDot status={row.target.status} />
      </span>
    );
  }
  const Icon = HEADING_ICON[row.kind as keyof typeof HEADING_ICON] ?? Folder;
  const tinted = row.kind === "project" || row.kind === "folder";
  return (
    <span
      className="flex items-center gap-2 py-1.5 pr-2 text-xs font-medium text-muted-foreground"
      style={{ paddingLeft: 8 + row.depth * INDENT }}
    >
      {tinted ? (
        <TintedMark icon={Icon} color={row.color ?? null} />
      ) : (
        <Icon className="size-3.5" />
      )}
      <span className="truncate">{row.name}</span>
    </span>
  );
}

export function LogTreePicker({
  rows,
  value,
  onChange,
  autoFocus = false,
  className,
}: {
  rows: LogTreeRow[];
  value: string;
  onChange: (key: string) => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const t = useTranslations("monitoring.logs");
  return (
    <div className={className}>
      <Combobox<LogTreeRow>
        items={rows}
        value={value}
        onChange={onChange}
        autoFocus={autoFocus}
        getKey={(r) => r.key}
        selectable={(r) => !!r.target}
        matches={logTreeMatches}
        displayValue={(r) => r.name}
        renderLeading={(r) =>
          r.target ? <TargetMark target={r.target} size={20} /> : null
        }
        renderOption={(r) => <TreeRowContent row={r} />}
        renderTrailing={(r) =>
          r.key === value && value ? <OpenTargetLink row={r} /> : null
        }
        placeholder={t("searchTargets")}
        searchPlaceholder={t("searchTargets")}
        emptyLabel={() => t("noTarget")}
      />
    </div>
  );
}

function OpenTargetLink({ row }: { row: LogTreeRow }) {
  const t = useTranslations("monitoring.logs");
  const label = t("openInTab", { name: row.name });
  return (
    <Link
      href={logTargetOverviewHref(row.key)}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.stopPropagation()}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <ExternalLink className="size-3.5" />
    </Link>
  );
}

export function LogChooser({
  rows,
  loading = false,
}: {
  rows: LogTreeRow[];
  loading?: boolean;
}) {
  const t = useTranslations("monitoring.logs");
  const router = useRouter();
  const hasTargets = loading || rows.some((r) => r.target);

  return (
    <div
      aria-busy={loading || undefined}
      className={cn(
        "flex min-h-0 flex-1 flex-col items-center overflow-y-auto p-6",
        // From the top, so the picker's list has room to open downward under the art.
        hasTargets && "justify-start pt-10 pb-24 sm:pt-14",
      )}
    >
      {hasTargets ? (
        <div className="w-full max-w-md">
          <div className="flex flex-col items-center text-center">
            <LogsGraphic className="h-auto w-140 max-w-[calc(100vw-3rem)]" />
            <h1 className={cn("mt-8", titleClass.page)}>{t("chooserTitle")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("chooserDescription")}
            </p>
          </div>
          {loading ? (
            <Bone box className="relative z-10 mt-6 w-full">
              <LogTreePicker
                rows={[]}
                value=""
                onChange={() => {}}
                className="w-full"
              />
            </Bone>
          ) : (
            <LogTreePicker
              rows={rows}
              value=""
              onChange={(key) => router.push(logTargetHref(key))}
              autoFocus
              className="relative z-10 mt-6"
            />
          )}
        </div>
      ) : (
        <EmptyState
          className="w-full flex-1"
          graphic={<LogSourcesEmptyArt />}
          title={t("emptyTitle")}
          docs="logs.where"
          description={t("emptyDescription")}
        />
      )}
    </div>
  );
}

export function LogTargetPicker({
  rows,
  value,
}: {
  rows: LogTreeRow[];
  value: string;
}) {
  const router = useRouter();

  React.useEffect(() => {
    if (!value) return;
    try {
      document.cookie = `${LOG_TARGET_COOKIE}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
    } catch {}
  }, [value]);

  return (
    <LogTreePicker
      rows={rows}
      value={value}
      onChange={(key) => {
        if (key !== value) router.push(logTargetHref(key));
      }}
      className="w-64 shrink-0"
    />
  );
}
