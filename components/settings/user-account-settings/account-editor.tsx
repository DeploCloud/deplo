"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PasswordField } from "@/components/ui/password-field";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import type { UserDetailDTO } from "@/lib/data/members/instance-users";
import { AccountHeader, AccountMeta } from "./account-header";
import {
  AccountConfirmDialogs,
  DangerZone,
  SecondFactorsSection,
} from "./danger-zone";
import { EditorSkeleton } from "./editor-skeleton";
import { PermissionsSection } from "./permissions-section";
import { Section } from "./section-shell";
import { Spinner } from "@/components/ui/spinner";

export interface EditUserSeedUser {
  userId: string;
  username: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
}

export interface EditUserSeedFlags {
  isInstanceAdmin: boolean;
  isInstanceOwner: boolean;
  suspended: boolean;
  canExposePorts: boolean;
  canMountHostVolumes: boolean;
  canConfigureTraefik: boolean;
  createdAt: string;
  teamCount: number;
}

interface Grants {
  isInstanceAdmin: boolean;
  canExposePorts: boolean;
  canMountHostVolumes: boolean;
  canConfigureTraefik: boolean;
  extensionGrants: string[];
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

const UPDATE_USER = /* GraphQL */ `
  mutation ($input: UpdateUserAdminInput!) {
    updateUserAdmin(input: $input) {
      userId
    }
  }
`;

export function UserAccountSettings({
  user,
  seed,
  isSelf,
  showHeader = true,
  onCancel,
  onSaved,
  onDeleted,
}: {
  user: EditUserSeedUser;
  seed?: EditUserSeedFlags;
  isSelf: boolean;
  showHeader?: boolean;
  onCancel?: () => void;
  onSaved?: () => void;
  onDeleted?: () => void;
}) {
  const t = useTranslations("account.userEditor");
  const tm = useTranslations("members.users");
  const tc = useTranslations("common");
  const router = useRouter();
  const [detail, setDetail] = React.useState<UserDetailDTO | null>(null);
  const [pending, startTransition] = React.useTransition();

  const [admin, setAdmin] = React.useState(seed?.isInstanceAdmin ?? false);
  const [exposePorts, setExposePorts] = React.useState(
    seed?.canExposePorts ?? false,
  );
  const [mountHostVolumes, setMountHostVolumes] = React.useState(
    seed?.canMountHostVolumes ?? false,
  );
  const [configureTraefik, setConfigureTraefik] = React.useState(
    seed?.canConfigureTraefik ?? false,
  );
  const [extensionGrants, setExtensionGrants] = React.useState<string[]>([]);
  const [password, setPassword] = React.useState("");

  const [suspended, setSuspended] = React.useState(seed?.suspended ?? false);
  const [savedGrants, setSavedGrants] = React.useState<Grants>({
    isInstanceAdmin: seed?.isInstanceAdmin ?? false,
    canExposePorts: seed?.canExposePorts ?? false,
    canMountHostVolumes: seed?.canMountHostVolumes ?? false,
    canConfigureTraefik: seed?.canConfigureTraefik ?? false,
    extensionGrants: [],
  });

  const [confirmSuspend, setConfirmSuspend] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [confirmResetTwoFactor, setConfirmResetTwoFactor] =
    React.useState(false);
  const [confirmResetPasskeys, setConfirmResetPasskeys] = React.useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = React.useState(false);
  const [passkeyCount, setPasskeyCount] = React.useState(0);
  const hasSeed = seed != null;

  React.useEffect(() => {
    let cancelled = false;
    gqlAction<{ userDetail: UserDetailDTO }, UserDetailDTO>(
      `query ($userId: ID!) {
        userDetail(userId: $userId) {
          userId
          username
          name
          email
          avatarColor
          avatarUrl
          createdAt
          isInstanceAdmin
          isInstanceOwner
          suspended
          canExposePorts
          canMountHostVolumes
          canConfigureTraefik
          twoFactorEnabled
          passkeyCount
          extensionGroups { slug name iconUrl permissions { name label } }
          extensionGrants
          teams { teamId teamName teamAvatarUrl role: rank }
        }
      }`,
      { userId: user.userId },
      (d) => d.userDetail,
    ).then((res) => {
      if (cancelled) return;
      if (res.ok && res.data) {
        setDetail(res.data);
        setSavedGrants({
          isInstanceAdmin: res.data.isInstanceAdmin,
          canExposePorts: res.data.canExposePorts,
          canMountHostVolumes: res.data.canMountHostVolumes,
          canConfigureTraefik: res.data.canConfigureTraefik,
          extensionGrants: res.data.extensionGrants,
        });
        // The seed from the list has no grants: they always come from here.
        setExtensionGrants(res.data.extensionGrants);
        setSuspended(res.data.suspended);
        setTwoFactorEnabled(res.data.twoFactorEnabled);
        setPasskeyCount(res.data.passkeyCount);
        if (!hasSeed) {
          setAdmin(res.data.isInstanceAdmin);
          setExposePorts(res.data.canExposePorts);
          setMountHostVolumes(res.data.canMountHostVolumes);
          setConfigureTraefik(res.data.canConfigureTraefik);
        }
      } else if (!res.ok) {
        toast.error(res.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user.userId, hasSeed]);

  const ready = hasSeed || detail != null;
  const createdAt = seed?.createdAt ?? detail?.createdAt ?? null;
  const teams = detail?.teams ?? null;
  const teamCount = teams?.length ?? seed?.teamCount ?? 0;

  const isOwner = seed?.isInstanceOwner ?? detail?.isInstanceOwner ?? false;
  const ownerLocked = isOwner && !isSelf;
  const ownerFlagsLocked = isOwner;
  const showDanger = !isSelf && !isOwner;

  const dirty =
    admin !== savedGrants.isInstanceAdmin ||
    exposePorts !== savedGrants.canExposePorts ||
    mountHostVolumes !== savedGrants.canMountHostVolumes ||
    configureTraefik !== savedGrants.canConfigureTraefik ||
    !sameSet(extensionGrants, savedGrants.extensionGrants) ||
    password.length > 0;

  function commit(patch: {
    grants?: Grants;
    suspended?: boolean;
    newPassword?: string;
  }) {
    const grants = patch.grants ?? savedGrants;
    return gqlAction<
      { updateUserAdmin: { userId: string } },
      { userId: string }
    >(
      UPDATE_USER,
      {
        input: {
          userId: user.userId,
          isInstanceAdmin: grants.isInstanceAdmin,
          canExposePorts: grants.canExposePorts,
          canMountHostVolumes: grants.canMountHostVolumes,
          canConfigureTraefik: grants.canConfigureTraefik,
          // Left out, they stay as they are: unknown before the detail arrives, or of an extension removed since.
          extensionGrants:
            detail &&
            !sameSet(grants.extensionGrants, savedGrants.extensionGrants)
              ? grants.extensionGrants
              : undefined,
          suspended: patch.suspended ?? suspended,
          newPassword: patch.newPassword || undefined,
        },
      },
      (d) => d.updateUserAdmin,
    );
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const grants: Grants = {
        isInstanceAdmin: admin,
        canExposePorts: exposePorts,
        canMountHostVolumes: mountHostVolumes,
        canConfigureTraefik: configureTraefik,
        extensionGrants,
      };
      const res = await commit({ grants, newPassword: password || undefined });
      if (res.ok) {
        setSavedGrants(grants);
        setPassword("");
        toast.success(tm("updated"));
        onSaved?.();
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  async function resetTwoFactor() {
    setTwoFactorEnabled(false);
    const res = await gqlAction<
      { resetUserTwoFactor: { userId: string } },
      { userId: string }
    >(
      `mutation ($userId: ID!) {
        resetUserTwoFactor(userId: $userId) { userId }
      }`,
      { userId: user.userId },
      (d) => d.resetUserTwoFactor,
    );
    if (!res.ok) {
      setTwoFactorEnabled(true);
      router.refresh();
      return { ok: false as const, error: res.error };
    }
    router.refresh();
    return { ok: true as const };
  }

  async function resetPasskeys() {
    const before = passkeyCount;
    setPasskeyCount(0);
    const res = await gqlAction(
      `mutation ($userId: ID!) {
        resetUserPasskeys(userId: $userId) { userId }
      }`,
      { userId: user.userId },
    );
    if (!res.ok) {
      setPasskeyCount(before);
      router.refresh();
      return { ok: false as const, error: res.error };
    }
    router.refresh();
    return { ok: true as const };
  }

  function reactivate() {
    startTransition(async () => {
      const res = await commit({ suspended: false });
      if (res.ok) {
        setSuspended(false);
        toast.success(t("reactivated"));
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <>
      {showHeader && (
        <AccountHeader
          user={user}
          isOwner={isOwner}
          isAdmin={savedGrants.isInstanceAdmin}
          suspended={suspended}
          email={detail?.email}
        />
      )}

      <form className="grid gap-4" onSubmit={onSubmit}>
        {!ready ? (
          <EditorSkeleton withDanger={!isSelf} />
        ) : (
          <>
            {ownerLocked && (
              <p className="rounded-xl border border-border bg-surface-strong p-3 text-xs text-muted-foreground">
                {t("ownerLocked")}
              </p>
            )}

            <AccountMeta
              createdAt={createdAt}
              teamCount={teamCount}
              suspended={suspended}
              teams={teams}
            />

            <PermissionsSection
              admin={admin}
              onAdminChange={setAdmin}
              exposePorts={exposePorts}
              onExposePortsChange={setExposePorts}
              mountHostVolumes={mountHostVolumes}
              onMountHostVolumesChange={setMountHostVolumes}
              configureTraefik={configureTraefik}
              onConfigureTraefikChange={setConfigureTraefik}
              isSelf={isSelf}
              ownerLocked={ownerLocked}
              ownerFlagsLocked={ownerFlagsLocked}
              extensionGroups={detail?.extensionGroups ?? []}
              extensionGrants={extensionGrants}
              onExtensionGrantsChange={setExtensionGrants}
              ready={detail != null}
            />

            <Section
              icon={KeyRound}
              title={tc("password.label")}
              info={t("passwordInfo")}
              docs="team.password"
            >
              <PasswordField
                id="reset-pw"
                label={null}
                value={password}
                onChange={setPassword}
                disabled={ownerLocked}
                placeholder={
                  ownerLocked ? t("passwordOwnerOnly") : t("passwordKeep")
                }
              />
            </Section>

            {passkeyCount > 0 && !isSelf && !ownerLocked && (
              <SecondFactorsSection
                pending={pending}
                onRemovePasskeys={() => setConfirmResetPasskeys(true)}
              />
            )}

            {showDanger && (
              <DangerZone
                suspended={suspended}
                twoFactorEnabled={twoFactorEnabled}
                pending={pending}
                onResetTwoFactor={() => setConfirmResetTwoFactor(true)}
                onSuspend={() => setConfirmSuspend(true)}
                onReactivate={reactivate}
                onDelete={() => setConfirmDelete(true)}
              />
            )}
          </>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onCancel && (
            <Button variant="outline" onClick={onCancel} disabled={pending}>
              {tc("cancel")}
            </Button>
          )}
          <Button
            type="submit"
            disabled={
              !ready ||
              pending ||
              ownerLocked ||
              !dirty ||
              (password.length > 0 && !passwordMeetsPolicy(password))
            }
            aria-busy={pending}
          >
            <span className="grid place-items-center">
              <span
                className={cn(
                  "col-start-1 row-start-1",
                  pending && "invisible",
                )}
              >
                {t("saveChanges")}
              </span>
              {pending && (
                <Spinner className="col-start-1 row-start-1 size-4" />
              )}
            </span>
          </Button>
        </div>
      </form>

      <AccountConfirmDialogs
        userId={user.userId}
        username={user.username}
        passkeyCount={passkeyCount}
        confirmSuspend={confirmSuspend}
        onConfirmSuspendChange={setConfirmSuspend}
        onSuspend={async () => {
          const res = await commit({ suspended: true });
          if (res.ok) {
            setSuspended(true);
            router.refresh();
          }
          return res;
        }}
        confirmResetTwoFactor={confirmResetTwoFactor}
        onConfirmResetTwoFactorChange={setConfirmResetTwoFactor}
        onResetTwoFactor={resetTwoFactor}
        confirmResetPasskeys={confirmResetPasskeys}
        onConfirmResetPasskeysChange={setConfirmResetPasskeys}
        onResetPasskeys={resetPasskeys}
        confirmDelete={confirmDelete}
        onConfirmDeleteChange={setConfirmDelete}
        onDeleted={() => onDeleted?.()}
      />
    </>
  );
}
