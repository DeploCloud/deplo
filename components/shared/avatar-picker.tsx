"use client";

import * as React from "react";
import { toast } from "sonner";
import { Camera } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  AVATAR_ACCEPT_ATTR,
  AVATAR_IMAGE_TYPES,
  type AvatarChoice,
  avatarChoiceFromUrl,
  avatarChoiceFromValue,
  avatarPreviewUrl,
  facePath,
  MAX_AVATAR_STRING_LEN,
  packRow,
  packsFor,
  previewSeed,
} from "@/lib/apps/avatar-shared";
import { ImageCropDialog } from "@/components/shared/image-crop-dialog";
import { TeamPlaceholder } from "@/components/shared/user-avatar";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import type { ActionResult } from "@/lib/result";
import { AvatarSourceDialog } from "./avatar-source-dialog";

export type AvatarSources = {
  choice: AvatarChoice;
  letters: string;
  team?: boolean;
};

/** A picture picked into the page's draft: nothing is written until the save bar saves it. */
export function useAvatarDraft(
  currentUrl: string | null,
  save: (image: string | null) => Promise<ActionResult<unknown>>,
  anchor: string,
) {
  const draft = useSavedDraft<string | null | undefined>(undefined, {
    anchor,
    save: (image) => save(image ?? null),
  });
  const touched = draft.value !== undefined;
  return {
    url: touched ? avatarPreviewUrl(draft.value) : currentUrl,
    choice: touched
      ? avatarChoiceFromValue(draft.value)
      : avatarChoiceFromUrl(currentUrl),
    dirty: draft.dirty,
    pick: async (image: string | null) => {
      draft.set(image);
      return { ok: true };
    },
  };
}

export function AvatarPicker({
  preview,
  hasImage = false,
  onSave,
  disabled,
  label,
  children,
  sources,
}: {
  preview?: React.ReactNode;
  hasImage?: boolean;
  onSave: (image: string | null) => Promise<{ ok: boolean; error?: string }>;
  disabled?: boolean;
  label?: string;
  children?: React.ReactNode;
  sources?: AvatarSources;
}) {
  const t = useTranslations("shared.avatar");
  const tc = useTranslations("common");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [pending, startTransition] = React.useTransition();
  const [dragging, setDragging] = React.useState(false);
  const [picked, setPicked] = React.useState<File | null>(null);
  const [choosing, setChoosing] = React.useState(false);
  const letters = sources?.letters;
  const team = sources?.team;
  React.useEffect(() => {
    const seed = letters === undefined ? "" : previewSeed(letters, team);
    if (!seed) return;
    for (const pack of packsFor(team))
      for (const tile of packRow(pack, seed)) {
        const img = new window.Image();
        img.src = facePath(tile.style, tile.preset, tile.seed);
      }
  }, [letters, team]);
  const busy = pending || disabled;

  function commit(image: string | null) {
    startTransition(async () => {
      const res = await onSave(image);
      if (!res.ok) toast.error(res.error ?? t("saveFailed"));
    });
  }

  function pick(file: File | null | undefined) {
    if (!file || busy) return;
    if (
      !AVATAR_IMAGE_TYPES.includes(
        file.type as (typeof AVATAR_IMAGE_TYPES)[number],
      )
    ) {
      toast.error(t("unsupported"));
      return;
    }
    setPicked(file);
  }

  return (
    <div
      className={cn(
        "grid items-center gap-y-1.5",
        // An empty second column would still take its gap and pull the picture off centre.
        children ? "grid-cols-[auto_1fr] gap-x-4" : "w-fit",
      )}
    >
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          sources ? setChoosing(true) : inputRef.current?.click()
        }
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files?.[0]);
        }}
        aria-label={label ?? t("change")}
        className={cn(
          "group relative col-start-1 row-start-1 cursor-pointer rounded-full transition outline-none",
          "focus-visible:ring-2 focus-visible:ring-ring",
          dragging && "ring-2 ring-ring",
          busy && "cursor-not-allowed opacity-60",
        )}
      >
        {preview}
        <span
          className={cn(
            "absolute inset-0 flex items-center justify-center rounded-full bg-background/70 opacity-0 transition",
            !busy && "group-hover:opacity-100 group-focus-visible:opacity-100",
            dragging && "opacity-100",
          )}
        >
          <Camera className="size-4 text-foreground" />
        </span>
      </button>
      {hasImage && !sources && (
        <Button
          variant="ghost"
          size="sm"
          className="col-start-1 row-start-2 h-7 justify-self-center px-2 text-xs text-muted-foreground hover:text-foreground"
          disabled={busy}
          onClick={() => commit(null)}
        >
          {tc("remove")}
        </Button>
      )}
      {children ? (
        <div className="col-start-2 row-start-1 min-w-0">{children}</div>
      ) : null}
      {sources ? (
        <AvatarSourceDialog
          open={choosing}
          onOpenChange={setChoosing}
          sources={sources}
          busy={Boolean(busy)}
          dragging={dragging}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            pick(e.dataTransfer.files?.[0]);
          }}
          onPick={(value) => {
            setChoosing(false);
            commit(value);
          }}
          onUpload={() => inputRef.current?.click()}
        />
      ) : null}
      <ImageCropDialog
        file={picked}
        variant="avatar"
        onClose={() => setPicked(null)}
        onCropped={(dataUri) => {
          setPicked(null);
          setChoosing(false);
          if (dataUri.length > MAX_AVATAR_STRING_LEN) {
            toast.error(t("tooLarge"));
            return;
          }
          commit(dataUri);
        }}
      />
      <input
        ref={inputRef}
        type="file"
        accept={AVATAR_ACCEPT_ATTR}
        className="hidden"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function FaceTile({
  src,
  label,
  selected,
  disabled,
  onClick,
  small = false,
}: {
  src: string | null;
  label: string;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      aria-label={label}
      title={label}
      className={cn(
        small ? "w-10" : "w-full",
        "rounded-full transition outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? cn(
              "ring-2 ring-primary ring-offset-background",
              small ? "ring-offset-1" : "ring-offset-2",
            )
          : small
            ? "opacity-70 hover:opacity-100"
            : "hover:opacity-80",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      {src ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={src}
          alt=""
          draggable={false}
          className="block w-full rounded-full bg-muted"
        />
      ) : (
        <TeamPlaceholder className="w-full" />
      )}
    </button>
  );
}
