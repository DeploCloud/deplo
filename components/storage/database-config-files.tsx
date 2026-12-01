"use client";

import * as React from "react";
import dynamic from "next/dynamic";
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
import { languageForPath } from "@/components/apps/editor-language";
import { gqlAction } from "@/lib/graphql-client";
import type { DatabaseDTO } from "@/lib/data/databases/rows";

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

function problemFor(row: Row, dataDir: string): string | null {
  const filePath = row.filePath.trim();
  const mountPath = row.mountPath.trim().replace(/\/+$/, "");
  if (!filePath) return "Give the file a name.";
  if (filePath.startsWith("/") || filePath.split("/").includes(".."))
    return 'The file name is relative, for example "postgresql.conf".';
  if (/[\s:$]/.test(filePath))
    return 'A file name cannot contain spaces, ":" or "$".';
  if (!mountPath.startsWith("/") || mountPath.length < 2)
    return "The path in the container must be absolute, like /etc/postgresql.conf.";
  if (/[\s:$]/.test(mountPath.slice(1)))
    return 'The path in the container cannot contain spaces, ":" or "$".';
  if (mountPath === dataDir || mountPath.startsWith(dataDir + "/"))
    return `${dataDir} holds the data itself. A file there is backed up with it and can stop the engine from starting.`;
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
  const mountsKey = JSON.stringify(db.mounts);
  const serverRows = React.useMemo(
    () => toRows(JSON.parse(mountsKey) as DatabaseDTO["mounts"]),
    [mountsKey],
  );
  const restart = useConfirmGate();
  const draft = useSavedDraft(serverRows, {
    anchor: "db-config-files",
    problem: (rs) =>
      rs.map((r) => problemFor(r, dataDir)).find(Boolean) ?? null,
    save: async (rs) => {
      if (!(await restart.ask())) return null;
      return gqlAction(
        `mutation($id: String!, $mounts: [DatabaseMountInput!]!) {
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

  const problems = rows.map((r) => problemFor(r, dataDir));

  const update = (key: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <Card id="db-config-files">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          Config files
          <ChangedDot show={draft.dirty} />
        </CardTitle>
        <CardDescription>
          Files Deplo writes next to the database and mounts into its container.
          Saving applies them: the container is{" "}
          <strong className="font-medium text-foreground">recreated</strong>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            No config files. The engine runs on its own defaults.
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
                    info="The file's name in this database's files directory on the server."
                    docs="databases.settings"
                  >
                    File name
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
                    info={`Where the engine reads it inside the container. Anything under ${dataDir} is refused - that is the data itself.`}
                    docs="databases.settings"
                  >
                    Path in the container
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
                  info="What Deplo writes into the file."
                  docs="databases.settings"
                >
                  What&apos;s in the file
                </FieldLabel>
                <TextEditor
                  value={row.content}
                  onChange={(content) => update(row.key, { content })}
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
                  Remove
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
          Add file
        </Button>
      </CardContent>
      <ConfirmAction
        {...restart.confirmProps}
        title="Apply the config files?"
        description="Deplo writes the files and recreates the database's container."
        consequence="The database restarts, so connected apps lose their connection for a few seconds."
        confirmLabel="Save and restart"
        variant="default"
      />
    </Card>
  );
}

function EditorSkeleton() {
  return (
    <div
      className="animate-pulse rounded-xl border border-input bg-surface"
      style={{ minHeight: EDITOR_MIN_HEIGHT }}
      aria-hidden
    />
  );
}
