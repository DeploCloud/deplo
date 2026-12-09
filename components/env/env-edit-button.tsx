"use client";

import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";

// On a secret only the note is editable, so the button stays live and says so.
export function EnvEditButton({
  secret,
  onClick,
  label,
  tooltip,
  disabled,
}: {
  secret: boolean;
  onClick: () => void;
  label?: string;
  tooltip?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("env");
  const blocked = Boolean(disabled);
  const button = (
    <Button
      variant="ghost"
      size="icon-sm"
      disabled={blocked}
      onClick={blocked ? undefined : onClick}
      aria-label={secret ? t("fields.editNote") : (label ?? t("fields.edit"))}
    >
      <Pencil className="size-4" />
    </Button>
  );
  const content = secret ? t("editButton.noteOnly") : tooltip;
  if (!content) return button;
  return (
    <SimpleTooltip content={content}>
      <span className="inline-flex">{button}</span>
    </SimpleTooltip>
  );
}
