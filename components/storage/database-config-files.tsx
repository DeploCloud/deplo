"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { Plus, TriangleAlert, Trash2 } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  ChangedDot,
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { useAppCan } from "@/components/apps/app-capabilities";
import { languageForPath } from "@/components/apps/editor-language";
import { gqlAction } from "@/lib/graphql-client";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import { Pulse } from "@/components/motion/pulse";

const TextEditor = dynamic(
  () => import("@/components/apps/text-editor").then((m) => m.TextEditor),
  { ssr: false, loading: () => <EditorSkeleton /> },
);

const EDITOR_MIN_HEIGHT = 200;

interface Row {
  key: string;
  filePath: string;
  content: string;
  mountPath: string;
}

let nextKey = 0;

function toRows(mounts: DatabaseDTO["mounts"]): Row[] {
  return mounts.map((m) => ({ key: `row-${nextKey++}`, ...m }));
}

const SUGGESTION: Record<string, { filePath: string; mountPath: string }> = {
  postgres: { filePath: "postgresql.conf", mountPath: "/etc/postgresql.conf" },
  mysql: { filePath: "my.cnf", mountPath: "/etc/mysql/conf.d/my.cnf" },
  mariadb: { filePath: "my.cnf", mountPath: "/etc/mysql/conf.d/my.cnf" },
  mongodb: { filePath: "mongod.conf", mountPath: "/etc/mongod.conf" },
  redis: {
    filePath: "redis.conf",
    mountPath: "/usr/local/etc/redis/redis.conf",
  },
  clickhouse: {
    filePath: "config.xml",
    mountPath: "/etc/clickhouse-server/config.d/config.xml",
  },
};

type ProblemWords = ReturnType<
  typeof useTranslations<"databases.configFiles.problem">
>;

function problemFor(row: Row, dataDir: string, t: ProblemWords): string | null {
  const filePath = row.filePath.trim();
  const mountPath = row.mountPath.trim().replace(/\/+$/, "");
  if (!filePath) return t("noName");
  if (filePath.startsWith("/") || filePath.split("/").includes(".."))
    return t("relative");
  if (/[\s:$]/.test(filePath)) return t("fileChars");
  if (!mountPath.startsWith("/") || mountPath.length < 2) return t("absolute");
  if (/[\s:$]/.test(mountPath.slice(1))) return t("pathChars");
  if (mountPath === dataDir || mountPath.startsWith(dataDir + "/"))
    return t("dataDir", { dir: dataDir });
  return null;
}

export function DatabaseConfigFiles({
  db,
  dataDir,
}: {
  db: DatabaseDTO;
  // `DB_DATA_DIRS` sits next to the compose renderer, which is server-only, so the page passes it in.
  dataDir: string;
}) {
  const t = useTranslations("databases.configFiles");
  const tp = useTranslations("databases.configFiles.problem");
  const tc = useTranslations("common");
  const mountsKey = JSON.stringify(db.mounts);
  const serverRows = React.useMemo(
    () => toRows(JSON.parse(mountsKey) as DatabaseDTO["mounts"]),
    [mountsKey],
  );
  const restart = useConfirmGate();
  const canEdit = useAppCan("configure_databases");
  const draft = useSavedDraft(serverRows, {
    anchor: "db-config-files",
    problem: (rs) =>
      rs.map((r) => problemFor(r, dataDir, tp)).find(Boolean) ?? null,
    save: async (rs) => {
      if (!(await restart.ask())) return null;
      return gqlAction(
        `mutation($id: ID!, $mounts: [DatabaseMountInput!]!) {
          setDatabaseMounts(id: $id, mounts: $mounts) { id }
        }`,
        {
          id: db.id,
          mounts: rs.map((r) => ({
            filePath: r.filePath.trim(),
            content: r.content,
            mountPath: r.mountPath.trim(),
          })),
        },
      );
    },
  });
  const rows = draft.value;
  const setRows = draft.set;
  const suggestion = SUGGESTION[db.type] ?? {
    filePath: "engine.conf",
    mountPath: "/etc/engine.conf",
  };

  const problems = rows.map((r) => problemFor(r, dataDir, tp));

  const update = (key: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <Card id="db-config-files">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <ChangedDot show={draft.dirty} />
        </CardTitle>
        <CardDescription>
          {t.rich("description", {
            strong: (c) => (
              <strong className="font-medium text-foreground">{c}</strong>
            ),
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          rows.map((row, i) => (
            <div
              key={row.key}
              className="space-y-3 rounded-xl border border-border p-3"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <FieldLabel
                    className="text-xs"
                    info={t("fileNameInfo")}
                    docs="databases.settings"
                  >
                    {t("fileName")}
                  </FieldLabel>
                  <Input
                    value={row.filePath}
                    onChange={(e) =>
                      update(row.key, { filePath: e.target.value })
                    }
                    placeholder={suggestion.filePath}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <FieldLabel
                    className="text-xs"
                    info={t("mountPathInfo", { dir: dataDir })}
                    docs="databases.settings"
                  >
                    {t("mountPath")}
                  </FieldLabel>
                  <Input
                    value={row.mountPath}
                    onChange={(e) =>
                      update(row.key, { mountPath: e.target.value })
                    }
                    placeholder={suggestion.mountPath}
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <FieldLabel
                  className="text-xs"
                  info={t("contentInfo")}
                  docs="databases.settings"
                >
                  {t("content")}
                </FieldLabel>
                <TextEditor
                  value={row.content}
                  onChange={(content) => update(row.key, { content })}
                  readOnly={!canEdit}
                  minHeight={EDITOR_MIN_HEIGHT}
                  language={languageForPath(row.filePath)}
                />
              </div>

              {problems[i] && (
                <p className="flex items-start gap-1.5 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-2 text-xs text-foreground">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-[var(--warning)]" />
                  <span>{problems[i]}</span>
                </p>
              )}

              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setRows((rs) => rs.filter((r) => r.key !== row.key))
                  }
                >
                  <Trash2 className="size-3.5" />
                  {tc("remove")}
                </Button>
              </div>
            </div>
          ))
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setRows((rs) => [
              ...rs,
              {
                key: `row-${nextKey++}`,
                filePath: "",
                content: "",
                mountPath: "",
              },
            ])
          }
        >
          <Plus className="size-3.5" />
          {t("add")}
        </Button>
      </CardContent>
      <ConfirmAction
        {...restart.confirmProps}
        title={t("confirmTitle")}
        description={t("confirmDescription")}
        consequence={t("confirmConsequence")}
        confirmLabel={t("confirm")}
        variant="default"
      />
    </Card>
  );
}

function EditorSkeleton() {
  return (
    <Pulse>
      <div
        className="rounded-xl border border-input bg-surface"
        style={{ minHeight: EDITOR_MIN_HEIGHT }}
        aria-hidden
      />
    </Pulse>
  );
}
