"use client";

import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/shared/confirm-action";

const SHOWN = 5;

export function ReplaceExistingConfirm({
  keys,
  noun,
  onClose,
  onConfirm,
}: {
  keys: string[];
  noun: "variable" | "override";
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("env.replace");
  const n = keys.length;
  const list =
    n > SHOWN
      ? t("more", { keys: keys.slice(0, SHOWN).join(", "), count: n - SHOWN })
      : keys.join(", ");
  return (
    <ConfirmAction
      open={n > 0}
      onOpenChange={(v) => !v && onClose()}
      title={t("title", { noun, count: n })}
      description={t.rich("description", {
        count: n,
        strong: (c) => <strong>{c}</strong>,
      })}
      consequence={t("consequence", { count: n, list })}
      confirmLabel={t("confirm")}
      optimistic
      onConfirm={async () => {
        onConfirm();
        return { ok: true };
      }}
    />
  );
}
