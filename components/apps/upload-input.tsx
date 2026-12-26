"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { FileArchive, CheckCircle2 } from "lucide-react";
import { UploadGraphic } from "@/components/apps/upload-graphic";
import { cn } from "@/lib/utils";
import { MAX_UPLOAD_BYTES, ACCEPT_ATTR } from "@/lib/deploy/upload-shared";
import { validateArchive, uploadArchive } from "@/lib/deploy/upload-client";
import { DocsLink } from "@/components/ui/docs-link";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";
import { Fill } from "@/components/motion/fill";

export interface CurrentUpload {
  filename: string;
  size: number;
  uploadedAt: string;
}

export function UploadInput({
  appId,
  current,
  onSelect,
  file,
  disabled = false,
}: {
  appId?: string;
  current?: CurrentUpload | null;
  onSelect?: (file: File | null) => void;
  file?: File | null;
  /** A surrounding fieldset does not reach a drop zone. */
  disabled?: boolean;
}) {
  const t = useTranslations("newApp.upload");
  const f = useFormats();
  const router = useRouter();
  const deferred = typeof onSelect === "function";
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = React.useState(false);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [picked, setPicked] = React.useState<File | null>(null);
  const selected = file !== undefined ? file : picked;

  const uploading = progress !== null;
  const closed = uploading || disabled;

  function pick() {
    if (!closed) inputRef.current?.click();
  }

  function handle(chosen: File) {
    const err = validateArchive(chosen);
    if (err) {
      toast.error(err);
      return;
    }

    if (deferred) {
      setPicked(chosen);
      onSelect!(chosen);
      return;
    }

    setProgress(0);
    uploadArchive(appId!, chosen, setProgress)
      .then(() => {
        setProgress(null);
        toast.success(t("saved"));
        router.refresh();
      })
      .catch((e: unknown) => {
        setProgress(null);
        toast.error(e instanceof Error ? e.message : t("failed"));
      });
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (closed) return;
    const file = e.dataTransfer.files?.[0];
    if (file) handle(file);
  }

  const shown = deferred
    ? selected
      ? { filename: selected.name, size: selected.size, uploadedAt: null }
      : null
    : current
      ? { ...current, uploadedAt: current.uploadedAt as string | null }
      : null;

  return (
    <div className="space-y-3">
      {shown && (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3">
          <FileArchive className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{shown.filename}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {shown.uploadedAt
                ? t("uploaded", {
                    size: f.bytes(shown.size),
                    time: f.timeAgo(shown.uploadedAt),
                  })
                : t("ready", { size: f.bytes(shown.size) })}
            </p>
          </div>
          <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
        </div>
      )}

      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        onClick={pick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            pick();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!closed) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        data-active={dragging || undefined}
        className={cn(
          "group flex min-h-72 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-border p-8 text-center transition-colors",
          dragging && "border-primary bg-primary-wash",
          uploading && "cursor-default opacity-80",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        {uploading ? (
          <>
            <Spinner className="mb-3 size-7 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              {t("uploading", { progress })}
            </p>
            <div className="mt-3 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted">
              <Fill
                className="h-full rounded-full bg-primary"
                width={`${progress}%`}
              />
            </div>
          </>
        ) : (
          <>
            <UploadGraphic className="mb-3" />
            <p className="text-sm font-medium">
              {shown ? t("replace") : t("drop")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("formats", { size: f.bytes(MAX_UPLOAD_BYTES) })}
            </p>
          </>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {t("hint")} <DocsLink topic="deploy.upload" />
      </p>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handle(file);
          e.target.value = "";
        }}
      />
    </div>
  );
}
