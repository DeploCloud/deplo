"use client";

import * as React from "react";
import { Check, Folder, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cn,
  isHexColor,
  normalizeHexColor,
  readableTextColor,
} from "@/lib/utils";
import { FOLDER_COLORS } from "@/lib/apps/folder-colors";
import type { Messages } from "@/lib/i18n/catalog";
import { SimpleTooltip } from "@/components/ui/tooltip";

type ColourKey = keyof Messages["overview"]["colourPicker"]["colours"];

export function FolderColorPicker({
  value,
  onChange,
  idPrefix = "folder-color",
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  idPrefix?: string;
}) {
  const t = useTranslations("overview.colourPicker");
  const [hex, setHex] = React.useState(value ?? "");

  const current = (value ?? "").toLowerCase();
  const colourName = (name: string) =>
    t(`colours.${name.toLowerCase() as ColourKey}`);
  const invalid = hex.trim() !== "" && !isHexColor(hex);
  const hexInput = React.useRef<HTMLInputElement>(null);
  // The form would save the last valid colour, not the one typed.
  React.useEffect(() => {
    hexInput.current?.setCustomValidity(invalid ? t("invalid") : "");
  }, [invalid, t]);

  function pick(next: string | null) {
    setHex(next ?? "");
    onChange(next);
  }

  function commitHex(next: string) {
    setHex(next);
    const trimmed = next.trim();
    if (!trimmed) {
      onChange(null);
      return;
    }
    if (isHexColor(trimmed)) onChange(normalizeHexColor(trimmed));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <SimpleTooltip content={t("default")}>
          <button
            type="button"
            onClick={() => pick(null)}
            aria-label={t("default")}
            aria-pressed={value == null}
            className={cn(
              "flex size-8 cursor-pointer items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground transition",
              value == null
                ? "ring-2 ring-ring ring-offset-2 ring-offset-background"
                : "hover:opacity-80",
            )}
          >
            <X className="size-4" />
          </button>
        </SimpleTooltip>
        {FOLDER_COLORS.map((c) => {
          const active = current === c.value;
          return (
            <SimpleTooltip key={c.value} content={colourName(c.name)}>
              <button
                type="button"
                onClick={() => pick(c.value)}
                aria-label={colourName(c.name)}
                aria-pressed={active}
                style={{
                  backgroundColor: c.value,
                  color: readableTextColor(c.value),
                }}
                className={cn(
                  "flex size-8 cursor-pointer items-center justify-center rounded-md border border-black/10 transition",
                  active
                    ? "ring-2 ring-ring ring-offset-2 ring-offset-background"
                    : "hover:opacity-80",
                )}
              >
                {active && <Check className="size-4" />}
              </button>
            </SimpleTooltip>
          );
        })}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-hex`}>{t("custom")}</Label>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={t("pick")}
            value={
              value && isHexColor(value) ? normalizeHexColor(value) : "#3b82f6"
            }
            onChange={(e) => commitHex(e.target.value)}
            className="size-9 shrink-0 cursor-pointer rounded-md border border-border bg-transparent p-0.5"
          />
          <Input
            ref={hexInput}
            id={`${idPrefix}-hex`}
            value={hex}
            onChange={(e) => commitHex(e.target.value)}
            placeholder="#3b82f6"
            spellCheck={false}
            aria-invalid={invalid}
          />
          <div
            className="flex size-9 shrink-0 items-center justify-center rounded-md border border-black/10"
            style={
              value
                ? { backgroundColor: value, color: readableTextColor(value) }
                : undefined
            }
          >
            <Folder
              className={cn("size-4", !value && "text-muted-foreground")}
            />
          </div>
        </div>
        {invalid ? (
          <p className="text-xs text-destructive">{t("invalid")}</p>
        ) : null}
      </div>
    </div>
  );
}

/** The colour picker in a dialog: `onSave` gets the colour picked, the draft starts over on each open. */
export function ColorPickerDialog({
  open,
  onOpenChange,
  title,
  value,
  idPrefix,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  value: string | null;
  idPrefix: string;
  onSave: (value: string | null) => void;
}) {
  const tc = useTranslations("common");
  const [draft, setDraft] = React.useState(value);
  const [wasOpen, setWasOpen] = React.useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setDraft(value);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    onOpenChange(false);
    onSave(draft);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <FolderColorPicker
            value={draft}
            onChange={setDraft}
            idPrefix={idPrefix}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit">{tc("save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
