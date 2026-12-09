"use client";

import { useTranslations } from "next-intl";
import { Textarea } from "@/components/ui/textarea";
import { FieldLabel } from "@/components/ui/info-tip";
import { NOTE_MAX } from "@/lib/env-file";

export function NoteField({
  value,
  onChange,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
}) {
  const t = useTranslations("env");
  return (
    <div className="space-y-2">
      <FieldLabel
        info={t("noteField.info", { max: NOTE_MAX })}
        docs="env.notes"
      >
        {t("fields.note")}
      </FieldLabel>
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("fields.notePlaceholder")}
        maxLength={NOTE_MAX}
        autoFocus={autoFocus}
        rows={3}
        className="min-h-0 font-sans"
      />
      <p className="text-xs text-muted-foreground">{t("fields.noteVisible")}</p>
    </div>
  );
}
