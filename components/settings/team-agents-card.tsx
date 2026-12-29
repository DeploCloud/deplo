"use client";

import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { Switch } from "@/components/ui/switch";
import { Bone } from "@/components/ui/skeleton";
import { AgentsGraphic } from "@/components/settings/agents-graphic";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";

export function TeamAgentsCard({
  enabled,
  canManage,
  agents,
  loading = false,
}: {
  enabled: boolean;
  canManage: boolean;
  agents: number;
  loading?: boolean;
}) {
  const t = useTranslations("platform.teamAgents");
  const draft = useSavedDraft(enabled, {
    anchor: "team-agents",
    save: (next) =>
      gqlAction<{ setMcpSettings: unknown }, unknown>(
        /* GraphQL */ `
          mutation SetMcpSettings($enabled: Boolean!) {
            setMcpSettings(enabled: $enabled) {
              enabled
            }
          }
        `,
        { enabled: next },
        (d) => d.setMcpSettings,
      ),
  });
  const on = draft.value;

  return (
    <Card className="flex flex-col md:col-span-2 xl:col-span-1">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip content={t("info")} docs="mcp.overview" />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="flex min-h-0 flex-1 items-center justify-center py-2">
          <AgentsGraphic className="h-19 w-auto xl:h-34.25 xl:-translate-y-3 2xl:h-36.5 3xl:h-41.25 3xl:-translate-y-2.25" />
        </div>
        <div
          id="team-agents"
          className="flex items-start justify-between gap-4 rounded-xl border border-border p-3"
        >
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-medium">
              {t("allow")}
              <ChangedDot show={draft.dirty} />
            </p>
            <p className="text-xs text-muted-foreground">{t("description")}</p>
            <p className="pt-1 text-xs text-muted-foreground">
              <Bone loading={loading}>{t("count", { count: agents })}</Bone>{" "}
              <Link
                href="/settings/agents"
                className="font-medium text-foreground underline underline-offset-2 hover:no-underline"
              >
                {t("connect")}
              </Link>
            </p>
          </div>
          <Bone box loading={loading} className="rounded-full">
            <Switch
              checked={on}
              onCheckedChange={draft.set}
              disabled={!canManage}
              aria-label={t("allow")}
            />
          </Bone>
        </div>
      </CardContent>
    </Card>
  );
}
