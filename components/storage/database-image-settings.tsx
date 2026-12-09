"use client";

import * as React from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("databases.image");
  const tf = useTranslations("databases.fields");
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
          `mutation($id: ID!, $input: UpdateDatabaseImageInput!) {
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
        <div className="space-y-1.5">
          <FieldLabel info={t("versionInfo")} docs="databases.settings">
            {tf("version")}
          </FieldLabel>
          {customImage.trim() !== "" ? (
            <>
              <Input value={version} disabled />
              <p className="text-xs text-muted-foreground">
                {t("versionIgnored")}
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
          <FieldLabel info={t("customImageInfo")} docs="databases.settings">
            {t("customImage")}
          </FieldLabel>
          <Input
            value={customImage}
            onChange={(e) => setCustomImage(e.target.value)}
            placeholder={t("customImagePlaceholder", {
              type: db.type,
              version: db.version,
            })}
            className="font-mono text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <FieldLabel info={t("customCommandInfo")} docs="databases.settings">
            {t("customCommand")}
          </FieldLabel>
          <Input
            value={customCommand}
            onChange={(e) => setCustomCommand(e.target.value)}
            placeholder={t("customCommandPlaceholder")}
            className="font-mono text-xs"
          />
          {redisCommandRisk && (
            <p className="flex items-start gap-1.5 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-2 text-xs text-foreground">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-[var(--warning)]" />
              <span>
                {t.rich("redisWarning", {
                  flag: "--requirepass <password>",
                  code: (c) => <code className="font-mono">{c}</code>,
                })}
              </span>
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
