"use client";

import { useTranslations } from "next-intl";
import { Archive, Trash2 } from "lucide-react";

import { AccessOption } from "@/components/servers/server-team-access";
import { useFormats } from "@/lib/i18n/format";

/** Keep or delete what an extension stored, on uninstall; keeping is the default (package §6). */
export function UninstallDataChoice({
  name,
  bytes,
  deleteData,
  onChange,
}: {
  name: string;
  bytes: number;
  deleteData: boolean;
  onChange: (deleteData: boolean) => void;
}) {
  const t = useTranslations("platform.extensions.uninstallData");
  const size = useFormats().bytes(bytes);
  return (
    <div role="radiogroup" aria-label={t("label")} className="grid gap-2">
      <AccessOption
        icon={Archive}
        title={t("keep")}
        description={t("keepHint", { size, name })}
        selected={!deleteData}
        onSelect={() => onChange(false)}
      />
      <AccessOption
        icon={Trash2}
        title={t("delete")}
        description={t("deleteHint", { size })}
        selected={deleteData}
        onSelect={() => onChange(true)}
      />
    </div>
  );
}
