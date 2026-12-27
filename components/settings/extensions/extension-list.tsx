"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  MoreHorizontal,
  Puzzle,
  Settings2,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Bone } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { Fill } from "@/components/motion/fill";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Collapse } from "@/components/shared/collapse";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { WarningNotice } from "@/components/shared/warning-notice";
import { useLastShown } from "@/components/shared/use-last-shown";
import { SettingCard } from "@/components/settings/deplo-settings-panel/setting-item";
import {
  ExtensionsFailedArt,
  NoExtensionsArt,
} from "@/components/art/settings";
import type { InstalledExtension } from "@/lib/data/extension-packages";
import type { WorkerHealth } from "@/lib/extensions/breaker";
import type { UploadFailure } from "@/lib/extensions/upload-client";
import type { ActionResult } from "@/lib/result";
import { useFormats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { missingSettings } from "./settings-fields";

export type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; extensions: InstalledExtension[] };

export type UploadState =
  | { kind: "idle" }
  | { kind: "uploading"; file: string; progress: number }
  | { kind: "failed"; file: string; failure: UploadFailure };

export function ExtensionsView({
  list,
  upload,
  dragging = false,
  onUpload,
  onRetry,
  onUninstall,
  onSettings,
  onResume,
  onDismiss,
}: {
  list: ListState;
  upload: UploadState;
  dragging?: boolean;
  onUpload: () => void;
  onRetry: () => void;
  onUninstall: (e: InstalledExtension) => void;
  onSettings: (e: InstalledExtension) => void;
  onResume: (e: InstalledExtension) => Promise<ActionResult<unknown>>;
  onDismiss: () => void;
}) {
  const t = useTranslations("platform.extensions");
  const tc = useTranslations("common");
  const busy = upload.kind === "uploading";
  const uploadButton = (size: "sm" | "default") => (
    <Button size={size} onClick={onUpload} disabled={busy}>
      <Upload className="size-4" />
      {size === "sm" ? (
        <>
          <span className="max-sm:hidden">{t("upload")}</span>
          <span className="sm:hidden">{t("uploadShort")}</span>
        </>
      ) : (
        t("upload")
      )}
    </Button>
  );

  const shown = useLastShown(upload.kind === "idle" ? null : upload);

  return (
    <div>
      <Collapse open={upload.kind !== "idle"}>
        <div className="pb-4">
          <UploadStatus
            upload={shown ?? upload}
            onChooseAnother={onUpload}
            onDismiss={onDismiss}
          />
        </div>
      </Collapse>
      {list.kind === "error" ? (
        <EmptyState
          graphic={<ExtensionsFailedArt />}
          title={t("loadFailed")}
          description={list.message}
          action={
            <Button variant="outline" onClick={onRetry}>
              {tc("tryAgain")}
            </Button>
          }
        />
      ) : list.kind === "ready" && list.extensions.length === 0 ? (
        <EmptyState
          className={cn(
            "transition-colors",
            dragging && "border-primary bg-primary-wash",
          )}
          graphic={<NoExtensionsArt />}
          title={dragging ? t("drop") : t("emptyTitle")}
          docs="extensions.overview"
          description={t("emptyDescription")}
          action={uploadButton("default")}
        />
      ) : (
        <div
          className={cn(
            "rounded-xl transition-shadow",
            dragging &&
              "ring-2 ring-primary ring-offset-2 ring-offset-background",
          )}
        >
          <SettingCard
            title={dragging ? t("drop") : t("title")}
            action={uploadButton("sm")}
          >
            <AnimatedHeight scroll={false}>
              <div className="divide-y divide-border">
                {list.kind === "loading"
                  ? SKELETON.map((e) => (
                      <ExtensionRow key={e.id} extension={e} loading />
                    ))
                  : list.extensions.map((e) => (
                      <ExtensionRow
                        key={e.id}
                        extension={e}
                        onUninstall={
                          e.origin === "profile"
                            ? undefined
                            : () => onUninstall(e)
                        }
                        onSettings={
                          e.origin === "profile" && !canSet(e)
                            ? undefined
                            : () => onSettings(e)
                        }
                        onResume={() => onResume(e)}
                      />
                    ))}
              </div>
            </AnimatedHeight>
          </SettingCard>
        </div>
      )}
    </div>
  );
}

const noop = () => {};

export function ExtensionsSkeleton() {
  return (
    <ExtensionsView
      list={{ kind: "loading" }}
      upload={{ kind: "idle" }}
      onUpload={noop}
      onRetry={noop}
      onUninstall={noop}
      onSettings={noop}
      onResume={async () => ({ ok: true })}
      onDismiss={noop}
    />
  );
}

const canSet = (e: InstalledExtension) =>
  e.settings.length + e.webhooks.length > 0 || e.approvedDestinations !== null;

export function ExtensionRow({
  extension: e,
  loading = false,
  onUninstall,
  onSettings,
  onResume,
}: {
  extension: InstalledExtension;
  loading?: boolean;
  onUninstall?: () => void;
  onSettings?: () => void;
  onResume?: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.extensions");
  const ts = useTranslations("shared");
  const missing = missingSettings(e.settings);
  return (
    <div className="p-4 sm:px-5">
      <div className="flex items-start gap-3">
        <Bone box loading={loading}>
          <div className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-secondary">
            <Puzzle className="size-5 text-muted-foreground" aria-hidden />
          </div>
        </Bone>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Bone loading={loading}>
              <span className="truncate text-sm font-medium">{e.name}</span>
            </Bone>
            {!loading && !e.verified && (
              <SimpleTooltip
                content={
                  <span className="text-balance">{t("unverifiedHint")}</span>
                }
              >
                <Badge variant="warning">
                  <ShieldAlert className="size-3" aria-hidden />
                  {t("unverified")}
                </Badge>
              </SimpleTooltip>
            )}
            {!loading && e.origin === "profile" && (
              <SimpleTooltip
                content={
                  <span className="text-balance">{t("profileHint")}</span>
                }
              >
                <Badge variant="secondary">{t("profile")}</Badge>
              </SimpleTooltip>
            )}
            {!loading && e.signedBy === "development" && (
              <SimpleTooltip
                content={
                  <span className="text-balance">
                    {t("developmentKeyHint")}
                  </span>
                }
              >
                <Badge variant="warning">
                  <ShieldAlert className="size-3" aria-hidden />
                  {t("developmentKey")}
                </Badge>
              </SimpleTooltip>
            )}
            {!loading && e.worker && e.status === "active" && (
              <StatusBadge
                status={e.worker.state}
                labels={{
                  running: t("worker.running"),
                  error: t("worker.error"),
                  paused: t("worker.paused"),
                }}
              />
            )}
            {!loading && e.status === "incompatible" && (
              <Badge variant="destructive">
                <TriangleAlert className="size-3" aria-hidden />
                {t("incompatible")}
              </Badge>
            )}
          </div>
          <p className="max-w-md text-sm text-balance text-muted-foreground">
            <Bone loading={loading}>{e.description}</Bone>
          </p>
          <p className="text-xs text-muted-foreground">
            <Bone loading={loading}>
              {t("by", { version: e.version, author: e.author.name })}
            </Bone>
          </p>
        </div>
        {!loading && onUninstall && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="-me-1 -mt-1.5 shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={ts("actionsFor", { name: e.name })}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {canSet(e) && (
                <DropdownMenuItem onSelect={onSettings}>
                  <Settings2 className="size-4" />
                  {t("settings.menu")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onSelect={onUninstall}>
                <Trash2 className="size-4" />
                {t("uninstall")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!loading && !onUninstall && onSettings && (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={onSettings}
            aria-label={t("settings.title", { name: e.name })}
          >
            <Settings2 className="size-4" />
            <span className="max-sm:hidden">{t("settings.menu")}</span>
          </Button>
        )}
      </div>
      {!loading && e.status === "incompatible" && (
        <div className="pt-3 sm:ps-13">
          <WarningNotice tone="destructive" title={t("incompatibleHint")}>
            {e.problem && (
              <span className="text-balance">
                {t(`incompatibleBody.${e.problem.needs}`, {
                  version: e.problem.version,
                })}
              </span>
            )}
          </WarningNotice>
        </div>
      )}
      {e.status === "active" && missing.length > 0 && (
        <div className="pt-3 sm:ps-13">
          <WarningNotice
            title={t("settings.missingTitle")}
            actions={
              <Button variant="outline" size="sm" onClick={onSettings}>
                {t("settings.open")}
              </Button>
            }
          >
            <span className="text-balance">
              {t("settings.missingBody", {
                labels: missing.map((s) => s.label).join(", "),
              })}
            </span>
          </WarningNotice>
        </div>
      )}
      {!loading &&
        e.status === "active" &&
        e.worker &&
        onResume &&
        hasNotice(e.worker) && (
          <div className="pt-3 sm:ps-13">
            <WorkerNotice name={e.name} worker={e.worker} onResume={onResume} />
          </div>
        )}
    </div>
  );
}

const hasNotice = (w: WorkerHealth) => w.state !== "running" && !!w.lastError;

/** The last failure, and while paused the way back: on its own at `pausedUntil`, or now with `onResume`. */
export function WorkerNotice({
  name,
  worker: w,
  onResume,
}: {
  name: string;
  worker: WorkerHealth;
  onResume?: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.extensions.worker");
  const f = useFormats();
  const [resuming, startResuming] = React.useTransition();
  if (w.state === "running" || !w.lastError) return null;
  const paused = w.state === "paused";
  const resume = () =>
    startResuming(async () => {
      const res = await onResume!();
      if (res.ok) toast.success(t("resumed", { name }));
      else toast.error(res.error);
    });
  return (
    <WarningNotice
      tone={paused ? "warning" : "destructive"}
      title={
        <span className="text-balance" suppressHydrationWarning>
          {paused
            ? t("pausedTitle")
            : t("errorTitle", { when: f.timeAgo(w.lastErrorAt ?? "") })}
        </span>
      }
      actions={
        paused &&
        onResume && (
          <Button
            variant="outline"
            size="sm"
            onClick={resume}
            disabled={resuming}
          >
            {resuming && <Spinner className="size-4" />}
            {t("resume")}
          </Button>
        )
      }
    >
      <span
        className="line-clamp-3 font-mono text-xs break-words"
        title={w.lastError}
      >
        {w.lastError}
      </span>
      {paused && w.pausedUntil && (
        <span className="mt-1 block text-balance" suppressHydrationWarning>
          {t("retry", { when: f.timeAgo(w.pausedUntil) })}
        </span>
      )}
    </WarningNotice>
  );
}

function UploadStatus({
  upload,
  onChooseAnother,
  onDismiss,
}: {
  upload: UploadState;
  onChooseAnother: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations("platform.extensions");
  const tc = useTranslations("common");
  if (upload.kind === "uploading") {
    const checking = upload.progress >= 100;
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-card px-4 py-3">
        <Spinner className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="truncate">
              {t(checking ? "checking" : "uploading", { file: upload.file })}
            </span>
            {!checking && (
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {upload.progress}%
              </span>
            )}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <Fill
              className="h-full rounded-full bg-primary"
              width={`${upload.progress}%`}
            />
          </div>
        </div>
      </div>
    );
  }
  if (upload.kind === "failed") {
    const f = upload.failure;
    const title = f.conflict
      ? t("failed.conflict")
      : t(`failed.${f.check ?? "other"}`);
    return (
      <WarningNotice
        tone="destructive"
        title={title}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={onChooseAnother}>
              {t("chooseAnother")}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onDismiss}
              aria-label={tc("dismiss")}
            >
              <X className="size-4" />
            </Button>
          </>
        }
      >
        <span className="block text-balance break-words">
          {sentence(f.message)}
        </span>
        <span className="mt-0.5 block truncate font-mono text-xs">
          {upload.file}
        </span>
      </WarningNotice>
    );
  }
  return null;
}

// Check messages start lowercase; a leading quote or path keeps its case.
const sentence = (s: string) => s.replace(/^[a-z]/, (c) => c.toUpperCase());

export const SKELETON: InstalledExtension[] = ["Uptime", "Backups report"].map(
  (name, i) => ({
    id: String(i),
    slug: name,
    name,
    version: "1.0.0",
    description: "Checks that every app answers on its address.",
    author: { name: "Acme Labs", url: null },
    verified: true,
    status: "active",
    problem: null,
    installedAt: "",
    origin: "upload",
    signedBy: null,
    worker: null,
    dataBytes: null,
    settings: [],
    webhooks: [],
    approvedDestinations: null,
  }),
);
