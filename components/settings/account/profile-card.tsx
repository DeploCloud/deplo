"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { KeyRound, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { avatarInitials, UserAvatar } from "@/components/shared/user-avatar";
import {
  AvatarPicker,
  useAvatarDraft,
} from "@/components/shared/avatar-picker";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import { gqlAction } from "@/lib/graphql-client";
import { normalizeUsername, validateUsername } from "@/lib/username";
import type { PublicUser } from "@/lib/types/identity";

export function ProfileCard({ user }: { user: PublicUser }) {
  const t = useTranslations("account.profile");
  const tm = useTranslations("members");
  const draft = useSavedDraft(
    { name: user.name, handle: user.username },
    {
      anchor: "acct-profile",
      problem: (d) =>
        !d.name.trim()
          ? t("nameEmpty")
          : validateUsername(normalizeUsername(d.handle)),
      save: (d) =>
        gqlAction(
          `mutation ($name: String!, $username: String) { updateProfile(name: $name, username: $username) }`,
          { name: d.name.trim(), username: d.handle },
        ),
    },
  );
  const { name, handle } = draft.value;
  const avatar = useAvatarDraft(
    user.avatarUrl,
    (image) =>
      gqlAction(`mutation($image: String) { updateMyAvatar(image: $image) }`, {
        image,
      }),
    "acct-avatar",
  );

  return (
    <ProfileFrame>
      <AvatarPicker
        label={t("changePicture")}
        hasImage={Boolean(avatar.url?.startsWith("data:"))}
        sources={{
          choice: avatar.choice,
          letters: avatarInitials(user.name, user.username),
        }}
        onSave={avatar.pick}
        preview={
          <UserAvatar
            name={user.name}
            username={user.username}
            avatarUrl={avatar.url}
            size="3xl"
          />
        }
      >
        <div id="acct-avatar" className="min-w-0">
          <p className="flex items-center gap-2 truncate text-base font-medium">
            {user.name}
            <ChangedDot show={avatar.dirty} />
          </p>
          <p className="mt-1 truncate text-sm text-muted-foreground">
            @{user.username}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {user.isInstanceAdmin && (
              <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                <ShieldCheck className="size-3" />
                {tm("instanceAdmin")}
              </Badge>
            )}
            <Badge
              variant={user.twoFactorEnabled ? "success" : "warning"}
              className="gap-1 px-1.5 py-0"
            >
              <KeyRound className="size-3" />
              {user.twoFactorEnabled ? t("twoFactorOn") : t("twoFactorOff")}
            </Badge>
          </div>
        </div>
      </AvatarPicker>
      <div id="acct-profile" className="mt-auto space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="acct-name" className="flex items-center gap-2">
              {t("displayName")}
              <ChangedDot show={draft.dirty} />
            </Label>
            <Input
              id="acct-name"
              value={name}
              onChange={(e) =>
                draft.set((d) => ({ ...d, name: e.target.value }))
              }
            />
          </div>
          <div className="space-y-2">
            <HandleLabel htmlFor="acct-handle" />
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                @
              </span>
              <Input
                id="acct-handle"
                value={handle}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="pl-7 font-mono text-sm"
                onChange={(e) =>
                  draft.set((d) => ({
                    ...d,
                    handle: e.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9_-]/g, "-"),
                  }))
                }
              />
            </div>
          </div>
        </div>
        {draft.problem && (
          <p className="text-sm text-destructive">{draft.problem}</p>
        )}
      </div>
    </ProfileFrame>
  );
}

export function ProfileFrame({ children }: { children: React.ReactNode }) {
  const t = useTranslations("account.profile");
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip content={t("info")} docs="team.security" />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        {children}
      </CardContent>
    </Card>
  );
}

export function HandleLabel({ htmlFor }: { htmlFor?: string }) {
  const t = useTranslations("account.profile");
  return (
    <FieldLabel htmlFor={htmlFor} info={t("handleInfo")} docs="team.security">
      {t("handle")}
    </FieldLabel>
  );
}
