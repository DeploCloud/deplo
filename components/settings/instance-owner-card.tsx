"use client";

import * as React from "react";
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
  const router = useRouter();
  const [successor, setSuccessor] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");

  const picked = candidates.find((c) => c.userId === successor) ?? null;
  const none = candidates.length === 0;

  return (
    <SettingItem
      icon={Crown}
      title="Instance owner"
      info="The owner is the one account no other admin can demote, suspend or delete. Only they can hand the instance to someone else."
      docs="instance.owner"
      description={
        ownerName ? (
          <>
            This instance belongs to{" "}
            <span className="inline-flex items-center gap-1.5 align-middle font-medium text-foreground">
              <UserAvatar
                name={ownerName}
                avatarUrl={ownerAvatarUrl}
                size="sm"
              />
              {ownerName}
            </span>
            .
          </>
        ) : (
          "Nobody owns this instance yet."
        )
      }
      control={
        viewerIsOwner &&
        (none ? (
          <DisabledTip content="There is no other instance admin to hand it to. Make someone an admin under Users first.">
            <Button variant="outline" size="sm" disabled>
              Transfer
            </Button>
          </DisabledTip>
        ) : (
          <ConfirmAction
            trigger={
              <Button variant="outline" size="sm">
                Transfer
              </Button>
            }
            onOpenChange={(v) => {
              if (v) return;
              setSuccessor("");
              setPassword("");
              setCode("");
            }}
            title="Hand this instance to another admin?"
            description={
              <>
                They become the only person who can edit their own account or
                transfer ownership.
              </>
            }
            consequence="You stay an instance admin, but they can demote you, and only they can give the crown back."
            confirmLabel="Transfer ownership"
            confirmText={picked?.username}
            confirmDisabled={!picked || !password}
            successMessage="Instance ownership transferred"
            extra={
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="instance-successor">Hand it to</Label>
                  <Combobox<OwnerCandidate>
                    id="instance-successor"
                    items={candidates}
                    value={successor}
                    onChange={setSuccessor}
                    getKey={(c) => c.userId}
                    matches={(c, q) => c.username.toLowerCase().includes(q)}
                    displayValue={(c) => `@${c.username}`}
                    placeholder="Pick an instance admin"
                    searchPlaceholder="Search admins"
                    emptyLabel={(hasItems) =>
                      hasItems
                        ? "No admin matches that"
                        : "No other instance admin"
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
                  <Label htmlFor="transfer-password">Your password</Label>
                  <RevealInput
                    id="transfer-password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                {viewerTwoFactorEnabled && (
                  <div className="space-y-2">
                    <Label htmlFor="transfer-code">
                      Code from your authenticator app
                    </Label>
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
              if (!picked)
                return { ok: false, error: "Pick an instance admin." };
              const res = await gqlAction(
                `mutation ($userId: String!, $password: String!, $code: String) {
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
