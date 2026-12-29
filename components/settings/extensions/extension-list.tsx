"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ChevronRight, Upload, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Link from "@/components/ui/link";
import { Bone } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ExtensionIcon } from "@/components/layout/extension-pages";
import { Fill } from "@/components/motion/fill";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { BetaChip } from "@/components/shared/beta-chip";
import { Collapse } from "@/components/shared/collapse";
import { EmptyState } from "@/components/shared/empty-state";
import { OverlayLink } from "@/components/shared/overlay-link";
import { PageHeader } from "@/components/shared/page-header";
import { StatusDot } from "@/components/shared/status-badge";
import { WarningNotice } from "@/components/shared/warning-notice";
import { useLastShown } from "@/components/shared/use-last-shown";
import {
  ExtensionsFailedArt,
  NoExtensionsArt,
} from "@/components/art/settings";
import type { InstalledExtension } from "@/lib/data/extensions/packages";
import type { UploadFailure } from "@/lib/extensions/upload-client";
import type { ActionResult } from "@/lib/result";
import { cn } from "@/lib/utils";
import { missingSettings } from "./settings-fields";
import { WorkerNotice } from "./worker-notice";

/** What a row of the list shows of an extension; its own page reads the rest. */
export type ListedExtension = Pick<
  InstalledExtension,
  | "id"
  | "slug"
  | "name"
  | "version"
  | "author"
  | "verified"
  | "status"
  | "origin"
  | "signedBy"
  | "worker"
  | "iconUrl"
  | "settings"
>;

export type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; extensions: ListedExtension[] };

export type UploadState =
  | { kind: "idle" }
  | { kind: "uploading"; file: string; progress: number }
  | { kind: "failed"; file: string; failure: UploadFailure };

export const extensionHref = (slug: string) => `/settings/extensions/${slug}`;

export function ExtensionsHeader({ actions }: { actions?: React.ReactNode }) {
  const nav = useTranslations("shell.nav");
  return (
    <PageHeader
      title={
        <span className="flex items-center gap-2">
          {nav("label.extensions")}
          <BetaChip />
        </span>
      }
      description={nav("tip.extensionSettings")}
      actions={actions}
    />
  );
}

export function ExtensionsView({
  list,
  upload,
  dragging = false,
  onUpload,
  onRetry,
  onResume,
  onDismiss,
}: {
  list: ListState;
  upload: UploadState;
  dragging?: boolean;
  // Null while this Deplo takes no upload.
  onUpload: (() => void) | null;
  onRetry: () => void;
  onResume: (e: ListedExtension) => Promise<ActionResult<unknown>>;
  onDismiss: () => void;
}) {
  const t = useTranslations("platform.extensions");
  const tc = useTranslations("common");
  const shown = useLastShown(upload.kind === "idle" ? null : upload);

  return (
    <div className="space-y-4">
      <ExtensionsHeader
        actions={
          onUpload && (
            <Button onClick={onUpload} disabled={upload.kind === "uploading"}>
              <Upload className="size-4" />
              {t("uploadShort")}
            </Button>
          )
        }
      />
      <div>
        <Collapse open={upload.kind !== "idle"}>
          <div className="pb-4">
            <UploadStatus
              upload={shown ?? upload}
              onChooseAnother={onUpload ?? onDismiss}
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
            description={t(onUpload ? "emptyDescription" : "emptyNoUploads")}
          />
        ) : (
          <div
            className={cn(
              "rounded-xl transition-shadow",
              dragging &&
                "ring-2 ring-primary ring-offset-2 ring-offset-background",
            )}
          >
            <ExtensionRows
              extensions={list.kind === "ready" ? list.extensions : null}
              onResume={onResume}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** A short row per extension, each leading to its own page; null while they load. */
export function ExtensionRows({
  extensions,
  onResume,
}: {
  extensions: ListedExtension[] | null;
  onResume?: (e: ListedExtension) => Promise<ActionResult<unknown>>;
}) {
  return (
    <Card className="overflow-hidden">
      <AnimatedHeight scroll={false}>
        <div className="divide-y divide-border">
          {(extensions ?? SKELETON).map((e) => (
            <ExtensionRow
              key={e.id}
              extension={e}
              loading={!extensions}
              onResume={onResume && (() => onResume(e))}
            />
          ))}
        </div>
      </AnimatedHeight>
    </Card>
  );
}

function ExtensionRow({
  extension: e,
  loading,
  onResume,
}: {
  extension: ListedExtension;
  loading: boolean;
  onResume?: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.extensions.settings");
  const active = !loading && e.status === "active";
  const missing = missingSettings(e.settings);
  return (
    <div
      className={cn(
        "relative p-4 transition-colors sm:px-5",
        !loading && "hover:bg-surface",
      )}
    >
      {!loading && <OverlayLink href={extensionHref(e.slug)} label={e.name} />}
      <div className="flex items-center gap-3">
        <Bone box loading={loading}>
          <ExtensionTile iconUrl={e.iconUrl} />
        </Bone>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="truncate text-sm font-medium">
            <Bone loading={loading}>{e.name}</Bone>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            <Bone loading={loading}>
              <ExtensionMeta extension={e} />
            </Bone>
          </p>
        </div>
        {!loading && <ExtensionStatus extension={e} />}
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
      </div>
      {active && missing.length > 0 && (
        <div className="relative pt-3 sm:ps-13">
          <WarningNotice
            title={t("missingTitle")}
            actions={
              <Button asChild variant="outline" size="sm">
                <Link href={`${extensionHref(e.slug)}?tab=settings`}>
                  {t("open")}
                </Link>
              </Button>
            }
          >
            <span className="text-balance">
              {t("missingBody", {
                labels: missing.map((s) => s.label).join(", "),
              })}
            </span>
          </WarningNotice>
        </div>
      )}
      {active && e.worker?.state === "paused" && e.worker.lastError && (
        <div className="relative pt-3 sm:ps-13">
          <WorkerNotice
            brief
            name={e.name}
            worker={e.worker}
            onResume={onResume}
          />
        </div>
      )}
    </div>
  );
}

export function ExtensionTile({ iconUrl }: { iconUrl: string | null }) {
  return (
    <div className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-secondary">
      <ExtensionIcon url={iconUrl} className="size-5 text-muted-foreground" />
    </div>
  );
}

/** Version, author, and whatever says where the package comes from. */
export function ExtensionMeta({
  extension: e,
}: {
  extension: Pick<
    ListedExtension,
    "version" | "author" | "verified" | "origin" | "signedBy"
  >;
}) {
  const t = useTranslations("platform.extensions");
  return [
    e.version,
    e.author.name,
    !e.verified && t("unverified"),
    e.origin === "profile" && t("profile"),
    e.signedBy === "development" && t("developmentKey"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** How it is doing; nothing for one with no code on the server. */
export function ExtensionStatus({
  extension: e,
}: {
  extension: Pick<ListedExtension, "status" | "worker">;
}) {
  const t = useTranslations("platform.extensions");
  const off = e.status === "incompatible";
  if (!off && !e.worker) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 text-sm whitespace-nowrap">
      <StatusDot status={off ? "error" : e.worker!.state} />
      <span className="max-sm:sr-only">
        {off ? t("incompatible") : t(`worker.${e.worker!.state}`)}
      </span>
    </span>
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

const SKELETON: ListedExtension[] = ["Uptime", "Backups report"].map(
  (name, i) => ({
    id: String(i),
    slug: name,
    name,
    version: "1.0.0",
    author: { name: "Acme Labs", url: null },
    verified: true,
    status: "active",
    origin: "upload",
    signedBy: null,
    worker: null,
    iconUrl: null,
    settings: [],
  }),
);
