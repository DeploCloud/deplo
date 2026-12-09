"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Crown } from "lucide-react";

import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import { Combobox } from "@/components/shared/combobox";
import { DisabledTip } from "@/components/ui/tooltip";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";

export type OwnerCandidate = {
  userId: string;
  username: string;
  avatarColor: string;
  avatarUrl: string | null;
};

export function InstanceOwnerRow({
  ownerName,
  ownerAvatarUrl,
  viewerIsOwner,
  viewerTwoFactorEnabled,
  candidates,
}: {
  ownerName: string | null;
  ownerAvatarUrl: string | null;
  viewerIsOwner: boolean;
  viewerTwoFactorEnabled: boolean;
  candidates: OwnerCandidate[];
}) {
  const t = useTranslations("platform.owner");
  const router = useRouter();
  const [successor, setSuccessor] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");

  const picked = candidates.find((c) => c.userId === successor) ?? null;
  const none = candidates.length === 0;

  return (
    <SettingItem
      icon={Crown}
      title={t("title")}
      info={t("info")}
      docs="instance.owner"
      description={
        ownerName
          ? t.rich("belongsTo", {
              name: ownerName,
              owner: (c) => (
                <span className="inline-flex items-center gap-1.5 align-middle font-medium text-foreground">
                  <UserAvatar
                    name={ownerName}
                    avatarUrl={ownerAvatarUrl}
                    size="sm"
                  />
                  {c}
                </span>
              ),
            })
          : t("nobody")
      }
      control={
        viewerIsOwner &&
        (none ? (
          <DisabledTip content={t("noOther")}>
            <Button variant="outline" size="sm" disabled>
              {t("transfer")}
            </Button>
          </DisabledTip>
        ) : (
          <ConfirmAction
            trigger={
              <Button variant="outline" size="sm">
                {t("transfer")}
              </Button>
            }
            onOpenChange={(v) => {
              if (v) return;
              setSuccessor("");
              setPassword("");
              setCode("");
            }}
            title={t("confirmTitle")}
            description={t("confirmBody")}
            consequence={t("consequence")}
            confirmLabel={t("confirm")}
            confirmText={picked?.username}
            confirmDisabled={!picked || !password}
            successMessage={t("transferred")}
            extra={
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="instance-successor">{t("successor")}</Label>
                  <Combobox<OwnerCandidate>
                    id="instance-successor"
                    items={candidates}
                    value={successor}
                    onChange={setSuccessor}
                    getKey={(c) => c.userId}
                    matches={(c, q) => c.username.toLowerCase().includes(q)}
                    displayValue={(c) => `@${c.username}`}
                    placeholder={t("pick")}
                    searchPlaceholder={t("search")}
                    emptyLabel={(hasItems) =>
                      hasItems ? t("noMatch") : t("noAdmin")
                    }
                    renderLeading={(c) => (
                      <UserAvatar
                        username={c.username}
                        avatarUrl={c.avatarUrl}
                        size="sm"
                      />
                    )}
                    renderOption={(c) => (
                      <span className="flex items-center gap-2">
                        <UserAvatar
                          username={c.username}
                          avatarUrl={c.avatarUrl}
                          size="sm"
                        />
                        @{c.username}
                      </span>
                    )}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="transfer-password">{t("password")}</Label>
                  <RevealInput
                    id="transfer-password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                {viewerTwoFactorEnabled && (
                  <div className="space-y-2">
                    <Label htmlFor="transfer-code">{t("code")}</Label>
                    <Input
                      id="transfer-code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </div>
                )}
              </div>
            }
            onConfirm={async () => {
              if (!picked) return { ok: false, error: t("pickError") };
              const res = await gqlAction(
                `mutation ($userId: ID!, $password: String!, $code: String) {
                  transferInstanceOwner(userId: $userId, password: $password, code: $code)
                }`,
                { userId: picked.userId, password, code: code || null },
              );
              if (res.ok) router.refresh();
              return res;
            }}
          />
        ))
      }
    />
  );
}
