"use client";

import * as React from "react";
import { TriangleAlert } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { DbVersionInput } from "@/components/storage/db-version-input";
import { gqlAction } from "@/lib/graphql-client";
import type { DatabaseDTO } from "@/lib/data/databases/rows";

export function DatabaseImageSettings({ db }: { db: DatabaseDTO }) {
  const draft = useSavedDraft(
    {
      version: db.version,
      customImage: db.customImage ?? "",
      customCommand: db.customCommand ?? "",
    },
    {
      anchor: "db-image",
      save: (d) =>
        gqlAction(
          `mutation($id: String!, $input: UpdateDatabaseImageInput!) {
          updateDatabaseImage(id: $id, input: $input) { id }
        }`,
          {
            id: db.id,
            input: {
              version: d.version.trim() || db.version,
              customImage: d.customImage.trim() || null,
              customCommand: d.customCommand.trim() || null,
            },
          },
        ),
    },
  );
  const { version, customImage, customCommand } = draft.value;
  const setVersion = (v: string) => draft.set((d) => ({ ...d, version: v }));
  const setCustomImage = (v: string) =>
    draft.set((d) => ({ ...d, customImage: v }));
  const setCustomCommand = (v: string) =>
    draft.set((d) => ({ ...d, customCommand: v }));

  const redisCommandRisk =
    db.type === "redis" &&
    customCommand.trim() !== "" &&
    !customCommand.includes("--requirepass");

  return (
    <Card id="db-image">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          Image & command
          <ChangedDot show={draft.dirty} />
        </CardTitle>
        <CardDescription>
          Override the engine image or its start command. Changes apply on the
          next <strong className="font-medium text-foreground">Redeploy</strong>
          .
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <FieldLabel
            info="Docker Hub tags load as you type. Downgrading across major versions can leave a data volume the new engine can't read."
            docs="databases.settings"
          >
            Version
          </FieldLabel>
          {customImage.trim() !== "" ? (
            <>
              <Input value={version} disabled />
              <p className="text-xs text-muted-foreground">
                A custom image is set, so the version tag is ignored.
              </p>
            </>
          ) : (
            <DbVersionInput
              engine={db.type}
              value={version}
              onChange={setVersion}
            />
          )}
        </div>

        <div className="space-y-1.5">
          <FieldLabel
            info="Runs instead of the derived engine image, e.g. timescale/timescaledb:2.15-pg16. Leave empty for the standard image."
            docs="databases.settings"
          >
            Custom image
          </FieldLabel>
          <Input
            value={customImage}
            onChange={(e) => setCustomImage(e.target.value)}
            placeholder={`default: ${db.type} ${db.version}`}
            className="font-mono text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <FieldLabel
            info="Replaces the container's start command verbatim. Leave empty to use the image default."
            docs="databases.settings"
          >
            Custom command
          </FieldLabel>
          <Input
            value={customCommand}
            onChange={(e) => setCustomCommand(e.target.value)}
            placeholder="image default"
            className="font-mono text-xs"
          />
          {redisCommandRisk && (
            <p className="flex items-start gap-1.5 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-2 text-xs text-foreground">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-[var(--warning)]" />
              <span>
                This command replaces Redis&apos;s default, which sets{" "}
                <code className="font-mono">--requirepass</code>. Without it the
                database has no password and the stored connection string and
                backups will stop authenticating. Add{" "}
                <code className="font-mono">
                  --requirepass &lt;password&gt;
                </code>{" "}
                unless you configure auth another way.
              </span>
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
