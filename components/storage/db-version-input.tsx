"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  VersionCombobox,
  type VersionItem,
} from "@/components/apps/version-combobox";
import type { DatabaseType } from "@/lib/types/database";

export function DbVersionInput({
  engine,
  value,
  onChange,
  id,
  className,
}: {
  engine: DatabaseType;
  value: string;
  onChange: (value: string) => void;
  id?: string;
  className?: string;
}) {
  const t = useTranslations("appSettings");
  const load = React.useCallback(async (): Promise<VersionItem[]> => {
    const r = await fetch(
      `/api/database-versions?engine=${encodeURIComponent(engine)}`,
    );
    const j = await r.json();
    const list = Array.isArray(j.versions) ? j.versions : [];
    return list.map((v: unknown) =>
      typeof v === "string"
        ? { value: v, label: v }
        : {
            value: String((v as VersionItem).value),
            label: String((v as VersionItem).label),
          },
    );
  }, [engine]);

  return (
    <VersionCombobox
      key={engine}
      value={value}
      onChange={onChange}
      load={load}
      placeholder={t("example", { value: "18" })}
      id={id}
      className={className}
    />
  );
}
