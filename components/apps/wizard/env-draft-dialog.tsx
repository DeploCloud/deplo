"use client";

import * as React from "react";
import { KeyRound, Variable } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tabs,
  SegmentedTabsList,
  SegmentedTabsTrigger,
} from "@/components/ui/tabs";
import { SlidingPanels } from "@/components/shared/sliding-panels";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { DocsLink } from "@/components/ui/docs-link";
import {
  EnvRowsEditor,
  filledRows,
  invalidRows,
  type EnvRow,
} from "@/components/env/env-rows-editor";
import { SecretRow } from "@/components/env/secret-row";

export interface DraftEnvRow {
  key: string;
  value: string;
  secret?: boolean;
  note?: string;
}

export interface LinkableSharedVar {
  id: string;
  key: string;
  type: "plain" | "secret";
  teamWide: boolean;
}

const TABS = ["variables", "shared"] as const;
type Tab = (typeof TABS)[number];

export function EnvDraftDialog({
  open,
  onOpenChange,
  rows,
  sharedIds,
  sharedVars,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: DraftEnvRow[];
  sharedIds: string[];
  sharedVars: LinkableSharedVar[];
  onSave: (rows: DraftEnvRow[], sharedIds: string[]) => void;
}) {
  const t = useTranslations("newApp.env");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("description")} <DocsLink topic="env.overview" />
          </DialogDescription>
        </DialogHeader>
        <EnvDraftBody
          rows={rows}
          sharedIds={sharedIds}
          sharedVars={sharedVars}
          onCancel={() => onOpenChange(false)}
          onSave={(next, ids) => {
            onSave(next, ids);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function EnvDraftBody({
  rows,
  sharedIds,
  sharedVars,
  onCancel,
  onSave,
}: {
  rows: DraftEnvRow[];
  sharedIds: string[];
  sharedVars: LinkableSharedVar[];
  onCancel: () => void;
  onSave: (rows: DraftEnvRow[], sharedIds: string[]) => void;
}) {
  const t = useTranslations("newApp.env");
  const tc = useTranslations("common");
  const [tab, setTab] = React.useState<Tab>("variables");
  const [draft, setDraft] = React.useState<EnvRow[]>(
    rows.length ? rows : [{ key: "", value: "" }],
  );
  const [secret, setSecret] = React.useState(rows.some((r) => r.secret));
  const [picked, setPicked] = React.useState<string[]>(sharedIds);

  const invalid = invalidRows(draft).length > 0;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (invalid) return;
    onSave(
      filledRows(draft).map((r) => ({
        key: r.key.trim(),
        value: r.value,
        secret: secret || undefined,
        note: r.note?.trim() || undefined,
      })),
      picked,
    );
  }

  return (
    <>
      <form onSubmit={onSubmit} className="grid gap-4">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <SegmentedTabsList>
            <SegmentedTabsTrigger value="variables">
              <Variable />
              {t("variables")}
            </SegmentedTabsTrigger>
            <SegmentedTabsTrigger value="shared">
              <KeyRound />
              {t("shared")}
            </SegmentedTabsTrigger>
          </SegmentedTabsList>
        </Tabs>

        <SlidingPanels
          panels={TABS}
          current={tab}
          labelFor={(p) => t(p)}
          render={(p) =>
            p === "variables" ? (
              <div className="space-y-3">
                <EnvRowsEditor rows={draft} onChange={setDraft} notes />
                <SecretRow secret={secret} onChange={setSecret} />
              </div>
            ) : sharedVars.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {t("noShared")}
              </p>
            ) : (
              <div className="focus-safe-scroll max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-1">
                {sharedVars.map((v) => (
                  <label
                    key={v.id}
                    className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 hover:bg-surface"
                  >
                    <Checkbox
                      checked={picked.includes(v.id)}
                      onCheckedChange={(on) =>
                        setPicked((ids) =>
                          on ? [...ids, v.id] : ids.filter((i) => i !== v.id),
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">
                      {v.key}
                    </span>
                    {v.type === "secret" && (
                      <Badge variant="outline" className="gap-1">
                        <KeyRound className="size-3" />
                        {t("secret")}
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {v.teamWide ? t("teamWide") : t("scoped")}
                    </span>
                  </label>
                ))}
              </div>
            )
          }
        />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {tc("cancel")}
          </Button>
          <Button type="submit" disabled={invalid}>
            {tc("save")}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
