"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, ShieldCheck } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { InfoTip } from "@/components/ui/info-tip";
import { Bone } from "@/components/ui/skeleton";
import { TwoFactorGraphic } from "@/components/settings/two-factor-graphic";
import { gqlAction } from "@/lib/graphql-client";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";

export function TeamSecurityCard({
  requireTwoFactor,
  canManage,
  without,
  total,
  loading = false,
}: {
  requireTwoFactor: boolean;
  canManage: boolean;
  without: number;
  total: number;
  loading?: boolean;
}) {
  const t = useTranslations("members");
  const draft = useSavedDraft(requireTwoFactor, {
    anchor: "team-two-factor",
    save: (next) =>
      gqlAction(
        `mutation ($input: UpdateTeamInput!) { updateTeam(input: $input) { id } }`,
        { input: { requireTwoFactor: next } },
      ),
  });
  const on = draft.value;

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("team.security")}
          <InfoTip
            content={t("team.securityInfo")}
            docs="team.requireTwoFactor"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="flex min-h-0 flex-1 items-center justify-center py-2">
          <TwoFactorGraphic className="h-auto w-68.5 max-w-full -translate-y-1.5 sm:w-56 sm:translate-y-0 md:w-43.5 md:-translate-y-1.25 lg:w-71.5 lg:-translate-y-3.75 xl:w-56 xl:-translate-y-1.75 2xl:w-83 2xl:-translate-y-3 3xl:w-99.25 3xl:-translate-y-1.5" />
        </div>
        <div
          id="team-two-factor"
          className="flex items-start justify-between gap-4 rounded-xl border border-border p-3"
        >
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-medium text-balance">
              {t("requireTwoFactor")}
              <ChangedDot show={draft.dirty} />
            </p>
            <p className="text-xs text-muted-foreground">
              {t("team.twoFactorHint")}
            </p>
          </div>
          <Bone box loading={loading} className="rounded-full">
            <Switch
              checked={on}
              onCheckedChange={draft.set}
              disabled={!canManage}
              aria-label={t("requireTwoFactor")}
            />
          </Bone>
        </div>
        {/* Always present, so the card keeps its height whatever the count. */}
        <Bone box loading={loading} className="w-full rounded-lg">
          {without > 0 ? (
            <div className="flex w-full items-center gap-3 rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 p-3">
              <AlertTriangle className="size-5 shrink-0 text-[var(--warning)]" />
              <p className="text-sm">
                {on
                  ? t("team.withoutOn", { without, total })
                  : t("team.withoutOff", { without, total })}
              </p>
            </div>
          ) : (
            <div className="flex w-full items-center gap-3 rounded-xl border border-border bg-surface p-3">
              <ShieldCheck className="size-5 shrink-0 text-[var(--success)]" />
              <p className="text-sm">{t("team.allSet")}</p>
            </div>
          )}
        </Bone>
      </CardContent>
    </Card>
  );
}
