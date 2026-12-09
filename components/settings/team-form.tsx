"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { InputBone, Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { TeamAvatar } from "@/components/shared/user-avatar";
import {
  AvatarPicker,
  useAvatarDraft,
} from "@/components/shared/avatar-picker";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { avatarSeedFromName } from "@/lib/apps/avatar-shared";
import { gqlAction } from "@/lib/graphql-client";

export function TeamForm({
  name: initialName,
  avatarUrl,
  canManage = true,
  loading = false,
}: {
  name: string;
  avatarUrl: string | null;
  canManage?: boolean;
  loading?: boolean;
}) {
  const t = useTranslations("members.team");
  const name = useSavedDraft(initialName, {
    anchor: "team-name",
    problem: (v) => (v.trim() ? null : t("needsName")),
    save: (v) =>
      gqlAction(
        `mutation($input: UpdateTeamInput!) { updateTeam(input: $input) { id } }`,
        { input: { name: v.trim() } },
      ),
  });
  const avatar = useAvatarDraft(
    avatarUrl,
    (image) =>
      gqlAction(
        `mutation($image: String) { updateTeamAvatar(image: $image) { id } }`,
        { image },
      ),
    "team-avatar",
  );

  const teamMark = (
    <TeamAvatar name={initialName} avatarUrl={avatar.url} size="4xl" />
  );

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 py-2">
        {loading ? (
          <Skeleton className="size-20 rounded-full" />
        ) : canManage ? (
          <div id="team-avatar" className="relative w-fit">
            <AvatarPicker
              label={t("changePicture")}
              hasImage={Boolean(avatar.url)}
              quiet
              sources={{
                team: true,
                choice: avatar.choice,
                letters: avatarSeedFromName(initialName),
              }}
              preview={teamMark}
              onSave={avatar.pick}
            />
            {avatar.dirty && (
              <span className="absolute top-1 right-1">
                <ChangedDot show />
              </span>
            )}
          </div>
        ) : (
          teamMark
        )}
        <p className="text-center text-xs text-muted-foreground">
          {canManage ? t("dropHint") : t("pictureHint")}
        </p>
      </div>
      <div
        id="team-name"
        className="space-y-2 rounded-xl border border-border p-3"
      >
        <Label htmlFor="team-name-input" className="flex items-center gap-2">
          {t("name")}
          <ChangedDot show={name.dirty} />
        </Label>
        <div className="flex gap-2">
          {loading ? (
            <div className="min-w-0 flex-1">
              <InputBone value={t("name")} />
            </div>
          ) : (
            <Input
              id="team-name-input"
              value={name.value}
              onChange={(e) => name.set(e.target.value)}
              disabled={!canManage}
              aria-invalid={name.problem != null}
              className="min-w-0 flex-1"
            />
          )}
        </div>
        {name.problem && (
          <p className="text-sm text-destructive">{name.problem}</p>
        )}
      </div>
    </div>
  );
}

export function TeamCard(props: React.ComponentProps<typeof TeamForm>) {
  const t = useTranslations("members.team");
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip content={t("description")} docs="team.overview" />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <TeamForm {...props} />
      </CardContent>
    </Card>
  );
}
