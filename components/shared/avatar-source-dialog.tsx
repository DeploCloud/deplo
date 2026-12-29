"use client";

import * as React from "react";
import { Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  AVATAR_ATTRIBUTION,
  AVATAR_VARIANTS,
  DEFAULT_PACK,
  facePath,
  packRow,
  packsFor,
  previewSeed,
} from "@/lib/apps/avatar-shared";
import { type AvatarSources, FaceTile } from "./avatar-picker";

function SourceCard({
  visual,
  label,
  selected,
  disabled,
  quiet = false,
  onClick,
}: {
  visual: React.ReactNode;
  label: string;
  selected: boolean;
  disabled?: boolean;
  quiet?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "flex items-center gap-3 rounded-xl border text-left font-medium transition-colors outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring",
        quiet ? "p-2 text-xs text-muted-foreground" : "p-3 text-sm",
        selected
          ? "border-primary bg-accent"
          : "border-border bg-card hover:bg-accent",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <span
        className={cn(
          "relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-secondary text-secondary-foreground",
          quiet ? "size-7" : "size-9",
        )}
      >
        {visual}
      </span>
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

export function AvatarSourceDialog({
  open,
  onOpenChange,
  sources,
  busy,
  dragging,
  onPick,
  onUpload,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: AvatarSources;
  busy: boolean;
  dragging: boolean;
  onPick: (value: string | null) => void;
  onUpload: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
}) {
  const t = useTranslations("shared.avatar");
  const { choice, letters } = sources;
  const seed = previewSeed(letters, sources.team);
  const worn = choice.kind === "generated" ? choice : null;
  const packs = packsFor(sources.team);
  const [pack, setPack] = React.useState(
    () => packs.find((p) => p.style === worn?.style) ?? DEFAULT_PACK,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn("sm:max-w-lg", dragging && "ring-2 ring-ring")}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <DialogHeader>
          <DialogTitle>
            {sources.team ? t("teamTitle") : t("profileTitle")}
          </DialogTitle>
          <DialogDescription>
            {sources.team ? t("teamDescription") : t("profileDescription")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-4 gap-2">
          {packRow(pack, seed).map((tile) => (
            <FaceTile
              key={`${tile.preset}:${tile.seed}`}
              src={
                tile.seed ? facePath(tile.style, tile.preset, tile.seed) : null
              }
              label={tile.label}
              disabled={busy || !tile.seed}
              selected={
                tile.derived
                  ? choice.kind === "initials"
                  : worn?.style === tile.style &&
                    worn.preset === tile.preset &&
                    worn.seed === tile.seed
              }
              onClick={() =>
                onPick(
                  tile.derived
                    ? null
                    : `${tile.style}:${tile.preset}:${tile.seed}`,
                )
              }
            />
          ))}
        </div>
        {packs.length > 1 ? (
          <div className="flex justify-center gap-2">
            {packs.map((p) => (
              <FaceTile
                key={p.style}
                small
                src={facePath(
                  p.style,
                  p.preset,
                  p.style === "initials" ? seed : AVATAR_VARIANTS[0],
                )}
                label={p.label}
                disabled={busy}
                selected={p.style === pack.style}
                onClick={() => setPack(p)}
              />
            ))}
          </div>
        ) : null}
        <div className="grid gap-2">
          <SourceCard
            quiet
            visual={
              choice.kind === "uploaded" ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={choice.src}
                  alt=""
                  draggable={false}
                  className="size-full object-cover"
                />
              ) : (
                <Upload className="size-3.5" />
              )
            }
            label={t("upload")}
            selected={choice.kind === "uploaded"}
            disabled={busy}
            onClick={onUpload}
          />
        </div>
        <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
          {t("credit")}{" "}
          {packs.some((p) => p.style === "glyphs")
            ? t.rich("remix", {
                style: AVATAR_ATTRIBUTION.style,
                creator: AVATAR_ATTRIBUTION.creator,
                sourceName: AVATAR_ATTRIBUTION.source,
                licenseName: AVATAR_ATTRIBUTION.license,
                source: (c) => (
                  <a
                    href={AVATAR_ATTRIBUTION.sourceUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="underline underline-offset-2 hover:text-foreground"
                  >
                    {c}
                  </a>
                ),
                license: (c) => (
                  <a
                    href={AVATAR_ATTRIBUTION.licenseUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="underline underline-offset-2 hover:text-foreground"
                  >
                    {c}
                  </a>
                ),
              })
            : null}
        </p>
      </DialogContent>
    </Dialog>
  );
}
