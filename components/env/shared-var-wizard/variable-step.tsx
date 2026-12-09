"use client";

import { useTranslations } from "next-intl";
import { EnvRowsEditor, type EnvRow } from "@/components/env/env-rows-editor";
import { SecretRow } from "@/components/env/secret-row";

export function VariableStep({
  rows,
  onRowsChange,
  editing,
  frozen,
  secret,
  onSecretChange,
}: {
  rows: EnvRow[];
  onRowsChange: (next: EnvRow[]) => void;
  editing: boolean;
  frozen: boolean;
  secret: boolean;
  onSecretChange: (v: boolean) => void;
}) {
  const t = useTranslations("env");
  return (
    <>
      <EnvRowsEditor
        rows={rows}
        onChange={onRowsChange}
        keyPlaceholder="DATABASE_URL"
        singleRow={editing}
        keyDisabled={editing}
        valueReadOnly={frozen}
        notes={!editing}
      />
      {frozen ? (
        <p className="text-xs text-muted-foreground">
          {t("editButton.blocked")} {t("wizard.stillShare")}
        </p>
      ) : (
        <SecretRow secret={secret} onChange={onSecretChange} />
      )}
    </>
  );
}
