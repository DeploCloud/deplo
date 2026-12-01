"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  ChevronRight,
  Fingerprint,
  KeyRound,
  Loader2,
  MonitorSmartphone,
  ShieldCheck,
} from "lucide-react";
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
import { AccountGraphic } from "@/components/settings/account-graphic";
import { Badge } from "@/components/ui/badge";
import { Bone, InputBone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import { gqlAction } from "@/lib/graphql-client";
import { normalizeUsername, validateUsername } from "@/lib/username";
import { cn } from "@/lib/utils";
import type { PublicUser } from "@/lib/types/identity";

function PendingLabel({
  pending,
  children,
}: {
  pending: boolean;
  children: React.ReactNode;
}) {
  return (
    <span className="grid place-items-center">
      <span className={cn("col-start-1 row-start-1", pending && "invisible")}>
        {children}
      </span>
      {pending && (
        <Loader2 className="col-start-1 row-start-1 size-4 animate-spin" />
      )}
    </span>
  );
}

export function AccountPanel({
  user,
  passkeys,
  sessions,
}: {
  user: PublicUser;
  passkeys: number;
  sessions: number;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfileCard user={user} />
        <EmailCard user={user} />
      </div>
      <SecurityCard
        twoFactorEnabled={user.twoFactorEnabled}
        passkeys={passkeys}
        sessions={sessions}
      />
    </div>
  );
}

function ProfileCard({ user }: { user: PublicUser }) {
  const draft = useSavedDraft(
    { name: user.name, handle: user.username },
    {
      anchor: "acct-profile",
      problem: (d) =>
        !d.name.trim()
          ? "Your display name can't be empty"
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
        label="Change your picture"
        hasImage={Boolean(avatar.url?.startsWith("data:"))}
        quiet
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
                Instance admin
              </Badge>
            )}
            <Badge
              variant={user.twoFactorEnabled ? "success" : "warning"}
              className="gap-1 px-1.5 py-0"
            >
              <KeyRound className="size-3" />
              {user.twoFactorEnabled ? "2FA on" : "2FA off"}
            </Badge>
          </div>
        </div>
      </AvatarPicker>
      <div id="acct-profile" className="mt-auto space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="acct-name" className="flex items-center gap-2">
              Display name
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

function EmailCard({ user }: { user: PublicUser }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [email, setEmail] = React.useState(user.email);
  const [password, setPassword] = React.useState("");
  const dirty = email.trim().toLowerCase() !== user.email;

  function save(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await gqlAction(
        `mutation ($email: String!, $currentPassword: String!) { updateEmail(email: $email, currentPassword: $currentPassword) }`,
        { email, currentPassword: password },
      );
      if (res.ok) {
        toast.success("Email updated");
        setPassword("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <EmailFrame>
      <form className="flex flex-1 flex-col gap-4" onSubmit={save}>
        <div className="space-y-2">
          <Label htmlFor="acct-email">Email</Label>
          <Input
            id="acct-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="acct-email-pw">Current password</Label>
          <RevealInput
            id="acct-email-pw"
            autoComplete="current-password"
            placeholder="The one you sign in with"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="mt-auto flex justify-end">
          <Button
            type="submit"
            size="sm"
            disabled={pending || !dirty || !password}
          >
            <PendingLabel pending={pending}>Update email</PendingLabel>
          </Button>
        </div>
      </form>
    </EmailFrame>
  );
}

function SecurityCard({
  twoFactorEnabled,
  passkeys,
  sessions,
}: {
  twoFactorEnabled: boolean;
  passkeys: number;
  sessions: number;
}) {
  const shortcuts = [
    { icon: KeyRound, label: "Password", status: "Change it here" },
    {
      icon: ShieldCheck,
      label: "Two-factor",
      status: twoFactorEnabled ? "On" : "Off",
    },
    {
      icon: Fingerprint,
      label: "Passkeys",
      status: passkeys === 0 ? "None yet" : `${passkeys} registered`,
    },
    {
      icon: MonitorSmartphone,
      label: "Sessions",
      status: `${sessions} active`,
    },
  ];

  return <SecurityShortcuts shortcuts={shortcuts} />;
}

const SHORTCUTS = [
  { icon: KeyRound, label: "Password", status: "Change it here" },
  { icon: ShieldCheck, label: "Two-factor" },
  { icon: Fingerprint, label: "Passkeys" },
  { icon: MonitorSmartphone, label: "Sessions" },
];

function SecurityShortcuts({
  shortcuts,
}: {
  shortcuts: { icon: typeof KeyRound; label: string; status?: string }[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          Security
          <InfoTip
            content="How this account proves it is you, and where it is signed in."
            docs="team.security"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-6 sm:flex-row">
        <AccountGraphic className="shrink-0" />
        <div className="grid w-full flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {shortcuts.map((s) => (
            <Link
              key={s.label}
              href="/settings/security"
              className="group flex items-center gap-3 rounded-xl border border-border p-3 transition-colors hover:border-foreground/20 hover:bg-accent"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary">
                <s.icon className="size-4 text-muted-foreground" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{s.label}</p>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {s.status ?? <Bone>Loading</Bone>}
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function ProfileFrame({ children }: { children: React.ReactNode }) {
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          Profile
          <InfoTip
            content="Your name, and the picture people see next to it."
            docs="team.security"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        {children}
      </CardContent>
    </Card>
  );
}

function EmailFrame({ children }: { children: React.ReactNode }) {
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          Email
          <InfoTip
            content="Where sign-in alerts and notifications go. Changing it needs your current password."
            docs="team.security"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">{children}</CardContent>
    </Card>
  );
}

function HandleLabel({ htmlFor }: { htmlFor?: string }) {
  return (
    <FieldLabel
      htmlFor={htmlFor}
      info="Your public handle across the instance. Lowercase letters, numbers, - and _."
      docs="team.security"
    >
      Handle
    </FieldLabel>
  );
}

export function AccountPanelSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfileFrame>
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1.5">
            <Skeleton className="col-start-1 row-start-1 size-16 rounded-full" />
            <div className="col-start-2 row-start-1 min-w-0">
              <div className="min-w-0">
                <p className="truncate text-base font-medium">
                  <Bone>Your name</Bone>
                </p>
                <p className="mt-1 truncate text-sm text-muted-foreground">
                  <Bone>@handle</Bone>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Bone box>
                    <Badge className="gap-1 px-1.5 py-0">
                      <KeyRound className="size-3" />
                      2FA on
                    </Badge>
                  </Bone>
                </div>
              </div>
            </div>
          </div>
          <div className="mt-auto space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Display name</Label>
                <InputBone value="Your name" />
              </div>
              <div className="space-y-2">
                <HandleLabel />
                <div className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                    @
                  </span>
                  <InputBone value="handle" className="pl-7 font-mono" />
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <Button size="sm" disabled>
                <PendingLabel pending={false}>Save</PendingLabel>
              </Button>
            </div>
          </div>
        </ProfileFrame>
        <EmailFrame>
          <div className="flex flex-1 flex-col gap-4">
            <div className="space-y-2">
              <Label>Email</Label>
              <InputBone value="name@example.com" />
            </div>
            <div className="space-y-2">
              <Label>Current password</Label>
              <RevealInput
                readOnly
                tabIndex={-1}
                placeholder="The one you sign in with"
              />
            </div>
            <div className="mt-auto flex justify-end">
              <Button size="sm" disabled>
                <PendingLabel pending={false}>Update email</PendingLabel>
              </Button>
            </div>
          </div>
        </EmailFrame>
      </div>
      <SecurityShortcuts shortcuts={SHORTCUTS} />
    </div>
  );
}
