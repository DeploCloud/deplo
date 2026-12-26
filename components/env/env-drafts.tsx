"use client";

import * as React from "react";
import {
  Info,
  MessageSquareText,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EnvValueInput } from "@/components/env/env-value-input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useSaveBarSection } from "@/components/shared/save-bar/save-bar";
import { NOTE_MAX } from "@/lib/env-file";
import { ENV_LIST_COLS } from "@/components/env/env-list";
import {
  draftTag,
  hasContent,
  invalidDraft,
  pasteIntoDrafts,
  savableDrafts,
  type Draft,
  type DraftTag,
  type KnownVar,
} from "@/components/env/env-drafts-model";
import { ExpandChevron } from "@/components/motion/expand-chevron";

const TAG = {
  fills: {
    label: "fills",
    className: "bg-success-wash text-[var(--success)]",
  },
  replaces: {
    label: "replaces",
    className: "bg-warning-wash-strong text-warning",
  },
  "secret-taken": {
    label: "secretTaken",
    className: "bg-destructive-wash-strong text-destructive",
  },
  loose: {
    label: "loose",
    className: "bg-warning-wash-strong text-warning",
  },
} as const satisfies Record<
  Exclude<DraftTag, null>,
  { label: string; className: string }
>;

export function EnvDraftRows({
  drafts,
  onChange,
  known,
  onSave,
}: {
  drafts: Draft[];
  onChange: (drafts: Draft[]) => void;
  known: KnownVar[];
  onSave: (drafts: Draft[]) => Promise<boolean>;
}) {
  const t = useTranslations("env.drafts");
  const single = drafts.length === 1;
  const savable = savableDrafts(drafts);
  const invalid = drafts.some(invalidDraft);
  const blocked = invalid || savable.length === 0;
  const saving = React.useRef(false);
  useSaveBarSection({
    dirty: drafts.some(hasContent),
    problem: invalid ? t("badName") : savable.length === 0 ? t("noName") : null,
    anchor: "env-drafts",
    save: () => onSave(savable),
    discard: () => onChange([]),
  });

  const set = (id: string, patch: Partial<Draft>) =>
    onChange(drafts.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  const drop = (id: string) => onChange(drafts.filter((d) => d.id !== id));

  return (
    <form
      id="env-drafts"
      className="divide-y divide-border"
      onSubmit={(e) => {
        e.preventDefault();
        if (blocked || saving.current) return;
        saving.current = true;
        void onSave(savable).finally(() => (saving.current = false));
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && single) onChange([]);
      }}
    >
      {drafts.map((d, i) => (
        <DraftRow
          key={d.id}
          draft={d}
          tag={draftTag(d, known)}
          first={i === 0}
          single={single}
          onSet={(patch) => set(d.id, patch)}
          onDrop={() => (single ? onChange([]) : drop(d.id))}
          onPaste={(text) => pasteIntoDrafts(drafts, d.id, text)}
          onPasted={onChange}
        />
      ))}
    </form>
  );
}

function DraftRow({
  draft: d,
  tag,
  first,
  single,
  onSet,
  onDrop,
  onPaste,
  onPasted,
}: {
  draft: Draft;
  tag: DraftTag;
  first: boolean;
  single: boolean;
  onSet: (patch: Partial<Draft>) => void;
  onDrop: () => void;
  onPaste: (text: string) => Draft[] | null;
  onPasted: (drafts: Draft[]) => void;
}) {
  const t = useTranslations("env");
  const tc = useTranslations("common");
  const bad = invalidDraft(d);
  const lines = d.note ? d.note.split("\n").length : 0;
  return (
    <div
      className={cn(
        "shadow-[inset_2px_0_0_var(--info)]",
        d.open && "bg-surface",
      )}
    >
      <div
        className={cn(
          ENV_LIST_COLS,
          "flex flex-wrap items-center gap-2 px-3 py-2",
        )}
      >
        <span className="max-md:hidden" />
        <button
          type="button"
          onClick={() => onSet({ open: !d.open })}
          aria-expanded={d.open}
          aria-label={d.open ? t("drafts.hideNote") : t("drafts.showNote")}
          className="flex h-8 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ExpandChevron open={d.open} className="size-4" />
        </button>
        <Input
          value={d.key}
          onChange={(e) => onSet({ key: e.target.value })}
          onPaste={(e) => {
            const next = onPaste(e.clipboardData.getData("text"));
            if (!next) return;
            e.preventDefault();
            onPasted(next);
          }}
          placeholder="KEY"
          aria-label={t("fields.key")}
          aria-invalid={bad}
          autoFocus={first && !d.key && !d.value}
          className={cn(
            "h-8 min-w-0 flex-1 basis-[calc(100%-2rem)] font-mono text-xs md:basis-auto",
            bad && "text-destructive focus-visible:ring-destructive",
          )}
        />
        <EnvValueInput
          value={d.value}
          onChange={(e) => onSet({ value: e.target.value })}
          placeholder={t("rowsEditor.valuePlaceholder")}
          aria-label={t("fields.value")}
          className="min-w-0 basis-full text-xs md:basis-auto"
        />
        <div className="flex min-w-0 flex-1 items-center gap-3 md:col-span-2">
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={d.secret}
              onCheckedChange={(secret) => onSet({ secret })}
            />
            {t("fields.secret")}
          </label>
          {tag ? (
            <span
              className={cn(
                "flex items-center gap-1 truncate rounded-xl px-1.5 py-0.5 text-[11px] whitespace-nowrap",
                TAG[tag].className,
              )}
            >
              {tag === "loose" && <MessageSquareText className="size-3" />}
              {t(`drafts.${TAG[tag].label}`)}
            </span>
          ) : (
            lines > 0 &&
            !d.open && (
              <span className="flex items-center gap-1 truncate rounded-xl bg-surface-strong px-1.5 py-0.5 text-[11px] whitespace-nowrap text-muted-foreground">
                <MessageSquareText className="size-3" />
                {t("drafts.noteLines", { count: lines })}
              </span>
            )
          )}
        </div>
        <div className="flex shrink-0 justify-end">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onDrop}
            aria-label={single ? tc("cancel") : tc("remove")}
            className="text-muted-foreground hover:text-destructive"
          >
            {single ? <X className="size-4" /> : <Trash2 className="size-4" />}
          </Button>
        </div>
      </div>
      {bad && (
        <p className="flex items-center gap-1.5 px-3 pb-2 text-xs text-destructive md:pl-[4.25rem]">
          <TriangleAlert className="size-3.5 shrink-0" />
          {t("drafts.invalid")}
        </p>
      )}
      {d.open && (
        <div className="space-y-2 px-3 pb-4 pl-9 md:pl-[4.25rem]">
          <Textarea
            value={d.note ?? ""}
            onChange={(e) => onSet({ note: e.target.value, noteLoose: false })}
            placeholder={t("drafts.notePlaceholder")}
            aria-label={
              d.key.trim()
                ? t("fields.noteFor", { key: d.key.trim() })
                : t("fields.noteForThis")
            }
            maxLength={NOTE_MAX}
            rows={Math.min(5, Math.max(2, lines))}
            className="min-h-0 font-sans text-xs leading-relaxed"
          />
          {d.noteLoose && d.note && (
            <p className="flex items-center gap-1.5 text-xs text-warning">
              <TriangleAlert className="size-3.5 shrink-0" />
              {t("fields.looseNote")}
              <button
                type="button"
                onClick={() => onSet({ note: undefined, noteLoose: false })}
                className="cursor-pointer text-foreground underline underline-offset-2"
              >
                {tc("remove")}
              </button>
            </p>
          )}
          {single && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Info className="size-3.5 shrink-0" />
                {t("drafts.pasteHint")}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onDrop}
              >
                {tc("cancel")}
              </Button>
            </div>
          )}
        </div>
      )}
      {!d.open && single && (
        <button type="submit" className="sr-only" tabIndex={-1}>
          {tc("save")}
        </button>
      )}
    </div>
  );
}
