"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "@/lib/nav";
import Link from "@/components/ui/link";
import { toast } from "sonner";
import { Crown, Lock, ShieldCheck, UserCog, UserMinus } from "lucide-react";

import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { RoleSelect } from "@/components/members/role-select";
import {
  PARTIAL_CAPABILITIES,
  PermissionPicker,
} from "@/components/settings/permission-picker";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EmptyState } from "@/components/shared/empty-state";
import { AccessDeltaBadge } from "@/components/members/access-delta-badge";
import { ScopePicker } from "@/components/settings/tokens/scope-picker/picker";
import {
  coversEverything,
  everythingSelection,
  type ScopeSelection,
} from "@/components/settings/tokens/scope-picker/selection";
import { gqlAction } from "@/lib/graphql-client";
import { useSaveBarSection } from "@/components/shared/save-bar/save-bar";
import {
  NODE_GRANTABLE_CAPABILITIES,
  PROJECT_SCOPED_CAPABILITIES,
  accessDelta,
  boundedBy,
  sameCapabilities,
} from "@/lib/membership-shared";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import type { MemberDTO } from "@/lib/data/members/roster";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import type { UserTeamAccessDTO } from "@/lib/data/user-access";
import { titleClass } from "@/components/shared/page-header";
import { MemberNothingToDoArt } from "@/components/art/access";
import { useFormats } from "@/lib/i18n/format";

const TABS = ["permissions", "activity", "advanced"] as const;
type TabId = (typeof TABS)[number];

export function MemberDetailTabs({
  activity,
  member,
  access,
  roles,
  tree,
  canAssignOwner,
  isSelf,
  canManageAccount,
  viewerIsPrimaryOwner,
  viewerTwoFactorEnabled,
  loading = false,
}: {
  loading?: boolean;
  activity: React.ReactNode;
  member: MemberDTO;
  access: UserTeamAccessDTO;
  roles: TeamRoleDTO[];
  tree: ScopeTreeTeam[];
  canAssignOwner: boolean;
  isSelf: boolean;
  canManageAccount: boolean;
  viewerIsPrimaryOwner: boolean;
  viewerTwoFactorEnabled: boolean;
}) {
  const t = useTranslations("members");
  const tc = useTranslations("common");
  const tp = useTranslations("permissions.caps");
  const f = useFormats();
  const router = useRouter();
  const params = useSearchParams();
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const [confirmTransfer, setConfirmTransfer] = React.useState(false);
  const [transferPassword, setTransferPassword] = React.useState("");
  const [transferCode, setTransferCode] = React.useState("");

  const tab = params.get("tab") as TabId;
  const active: TabId = TABS.includes(tab) ? tab : "permissions";

  function selectTab(next: string) {
    const q = new URLSearchParams(params.toString());
    if (next === TABS[0]) q.delete("tab");
    else q.set("tab", next);
    const s = q.toString();
    window.history.replaceState(
      null,
      "",
      s ? `?${s}` : window.location.pathname,
    );
  }

  const savedRole = roles.find((r) => r.id === access.roleId) ?? null;
  const initial = React.useMemo(
    () => ({
      roleId: access.roleId,
      selection: access.granular
        ? toSelection(access.nodes)
        : union(reachOf(savedRole, tree), toSelection(access.nodes)),
      capabilities: access.baseCapabilities,
      groups: groupNodes(access.nodes),
    }),
    [access, savedRole, tree],
  );

  // What was last saved: the props once a refresh lands, our own edit right after Save.
  const [baseline, setBaseline] = React.useState(initial);
  const [seenInitial, setSeenInitial] = React.useState(initial);
  if (seenInitial !== initial) {
    setSeenInitial(initial);
    setBaseline(initial);
  }
  const [roleId, setRoleId] = React.useState<string | null>(initial.roleId);
  const [selection, setSelection] = React.useState<ScopeSelection>(
    initial.selection,
  );
  const [caps, setCaps] = React.useState<Capability[]>(initial.capabilities);

  const role = roles.find((r) => r.id === roleId) ?? null;
  const roleReach = React.useMemo(() => reachOf(role, tree), [role, tree]);
  const roleCaps = React.useMemo(() => effectiveCapabilities(role), [role]);
  const reachEditable = (role?.scope?.environmentIds.length ?? 0) === 0;

  function pickRole(id: string) {
    const next = roles.find((r) => r.id === id) ?? null;
    setRoleId(id);
    setSelection(reachOf(next, tree));
    setCaps(effectiveCapabilities(next));
  }

  const ticked = tickedIds(selection);
  const covers = coversRoleReach(selection, role, tree);
  const granular = reachEditable && !covers;
  const extra = subtract(selection, roleReach);
  const delta = accessDelta({
    capabilities: caps,
    roleCapabilities: roleCaps,
    granular,
    nodeIds: ticked,
    roleNodeIds: role?.scope ? scopeIds(role.scope) : null,
  });

  const dirty =
    roleId !== baseline.roleId ||
    !sameSelection(selection, baseline.selection) ||
    !sameCapabilities(caps, baseline.capabilities);

  const lockReason = access.isFounder
    ? t("detail.lock.founder")
    : isSelf
      ? t("detail.lock.self")
      : member.role === "owner" && !canAssignOwner
        ? t("detail.lock.owner")
        : null;
  const readOnly = lockReason != null;
  const canRemove = !readOnly;
  const canTransfer = viewerIsPrimaryOwner && !isSelf && !member.isPrimaryOwner;
  const onNodes = boundedBy(caps, NODE_GRANTABLE_CAPABILITIES);
  const reachLimited = granular || role?.scope != null;
  const nothingTicked = ticked.length === 0 && tree.length > 0;
  const nothingAllowed =
    (reachLimited ? onNodes : caps).filter((c) => c !== "view").length === 0;
  const blocked = readOnly || !roleId || nothingTicked || nothingAllowed;
  const blockedReason = readOnly
    ? null
    : !roleId
      ? t("detail.blocked.pickRole")
      : nothingTicked
        ? t("detail.blocked.tickPlace")
        : !nothingAllowed
          ? null
          : reachLimited
            ? t("detail.blocked.wholeTeamOnly", {
                permission: tp("deploy_apps.label"),
              })
            : t("detail.blocked.pickPermission");

  useSaveBarSection({
    dirty: dirty && !readOnly,
    problem: blockedReason,
    anchor: "member-permissions",
    discard: () => {
      setRoleId(baseline.roleId);
      setSelection(baseline.selection);
      setCaps(baseline.capabilities);
    },
    save: async () => {
      if (blocked || !roleId) return false;
      const targets = buildGrants(
        granular ? selection : extra,
        baseline.groups,
        onNodes,
        !sameCapabilities(caps, baseline.capabilities),
      );
      const res = await gqlAction(
        `mutation ($input: SetMemberAccessInput!) {
          setMemberAccess(input: $input) { teamId }
        }`,
        {
          input: {
            userId: member.userId,
            roleId,
            granular,
            targets,
            capabilities: caps,
          },
        },
      );
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      setBaseline({
        roleId,
        selection,
        capabilities: caps,
        groups: savedGroups(targets),
      });
      return true;
    },
  });

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          {loading ? (
            <Skeleton className="size-10 shrink-0 rounded-full" />
          ) : (
            <UserAvatar
              name={member.name}
              username={member.username}
              avatarUrl={member.avatarUrl}
              size="xl"
            />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className={titleClass.page}>
                <Bone loading={loading}>@{member.username}</Bone>
              </h1>
              {member.roleName && (
                <Bone box loading={loading}>
                  <Badge variant="outline">{member.roleName}</Badge>
                </Bone>
              )}
              {!loading && (
                <AccessDeltaBadge delta={delta} roleName={role?.name ?? null} />
              )}
              {member.isPrimaryOwner && (
                <Badge variant="secondary" className="gap-1">
                  <Crown className="size-3" />
                  {t("primaryOwner")}
                </Badge>
              )}
              {member.isInstanceAdmin && (
                <Badge variant="secondary" className="gap-1">
                  <ShieldCheck className="size-3" />
                  {t("instanceAdmin")}
                </Badge>
              )}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              <Bone loading={loading}>
                {member.name && member.name !== member.username
                  ? `${member.name} · `
                  : ""}
                {t("detail.joined", {
                  time: loading ? "2 months ago" : f.timeAgo(member.createdAt),
                })}
              </Bone>
            </p>
          </div>
          {canManageAccount && (
            <Bone box loading={loading} className="ml-auto">
              <Button asChild variant="outline" size="sm" className="ml-auto">
                <Link href={`/settings/users?user=${member.userId}`}>
                  <UserCog className="size-4" />
                  {t("detail.manageAccount")}
                </Link>
              </Button>
            </Bone>
          )}
        </div>
      </header>

      <Tabs value={active} onValueChange={selectTab}>
        <UnderlineTabsList>
          <UnderlineTabsTrigger value="permissions">
            {t("detail.tabs.permissions")}
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger value="activity">
            {t("detail.tabs.activity")}
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger value="advanced">
            {tc("advanced")}
          </UnderlineTabsTrigger>
        </UnderlineTabsList>

        <div id="member-permissions" className="space-y-6">
          <TabsContent value="permissions" className="space-y-4 pt-2">
            {lockReason && (
              <div className="flex items-center gap-3 rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 p-3">
                <Lock className="size-5 shrink-0 text-[var(--warning)]" />
                <p className="text-sm">{lockReason}</p>
              </div>
            )}
            {!access.isFounder && (
              <Card>
                <CardContent className="pt-6">
                  {readOnly ? (
                    <p className="text-sm text-muted-foreground">
                      {t("detail.roleReadOnly", {
                        role: member.roleName ?? t("custom"),
                      })}
                    </p>
                  ) : (
                    <RoleSelect
                      roles={roles}
                      value={roleId}
                      onChange={pickRole}
                      canAssignOwner={canAssignOwner}
                      isCustom={access.roleId == null}
                      loading={loading}
                    />
                  )}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardContent className="pt-6">
                <ScopePicker
                  tree={tree}
                  selection={selection}
                  onChange={setSelection}
                  disabled={readOnly || !reachEditable}
                  teamPickable={false}
                  info={
                    reachEditable
                      ? t("detail.reachInfo")
                      : t("detail.reachFixed", { role: role?.name ?? "" })
                  }
                  docs="team.limitedAccess"
                  emptyNote={t("detail.reachEmpty")}
                  notice={blockedReason}
                  loading={loading}
                />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-3 pt-6">
                <PermissionPicker
                  loading={loading}
                  capabilities={caps}
                  onChange={setCaps}
                  disabled={readOnly}
                  hint={t("detail.pickerHint")}
                  muted={
                    reachLimited
                      ? {
                          caps: ALL_CAPABILITIES.filter(
                            (c) => !NODE_GRANTABLE_CAPABILITIES.includes(c),
                          ),
                          reason: t("detail.mutedReason"),
                        }
                      : undefined
                  }
                />
              </CardContent>
            </Card>
          </TabsContent>
        </div>

        <TabsContent value="activity" className="pt-2">
          {activity}
        </TabsContent>

        <TabsContent value="advanced" className="space-y-4 pt-2">
          {canTransfer && (
            <Card className="border-destructive/40">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {t("detail.transferTitle")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("detail.transferDescription", {
                      username: member.username,
                    })}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
                  onClick={() => setConfirmTransfer(true)}
                >
                  <Crown className="size-4" />
                  {t("detail.transfer")}
                </Button>
              </CardContent>
            </Card>
          )}

          {canRemove && (
            <Card className="border-destructive/40">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {t("detail.removeTitle")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("detail.removeDescription")}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
                  onClick={() => setConfirmRemove(true)}
                >
                  <UserMinus className="size-4" />
                  {tc("remove")}
                </Button>
              </CardContent>
            </Card>
          )}

          {!canTransfer && !canRemove && (
            <EmptyState
              graphic={<MemberNothingToDoArt />}
              title={t("detail.nothingTitle")}
              description={
                member.isPrimaryOwner
                  ? t("detail.nothingPrimaryOwner")
                  : isSelf
                    ? t("detail.nothingSelf")
                    : t("detail.nothingOther")
              }
            />
          )}
        </TabsContent>
      </Tabs>

      {canTransfer && (
        <ConfirmAction
          open={confirmTransfer}
          onOpenChange={(v) => {
            setConfirmTransfer(v);
            if (!v) {
              setTransferPassword("");
              setTransferCode("");
            }
          }}
          title={t("detail.transferConfirmTitle", {
            username: member.username,
          })}
          description={t.rich("transfer.description", {
            username: member.username,
            strong: (c) => <strong>{c}</strong>,
          })}
          consequence={t("transfer.consequence")}
          confirmLabel={t("transfer.confirm")}
          confirmText={member.username}
          successMessage={t("transfer.success")}
          extra={
            <div className="grid gap-4">
              <div className="space-y-2">
                <Label htmlFor="transfer-password">{t("password")}</Label>
                <RevealInput
                  id="transfer-password"
                  autoComplete="current-password"
                  value={transferPassword}
                  onChange={(e) => setTransferPassword(e.target.value)}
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
                    value={transferCode}
                    onChange={(e) => setTransferCode(e.target.value)}
                  />
                </div>
              )}
            </div>
          }
          onConfirm={async () => {
            const res = await gqlAction(
              `mutation ($userId: ID!, $password: String!, $code: String) {
                transferTeamOwnership(userId: $userId, password: $password, code: $code)
              }`,
              {
                userId: member.userId,
                password: transferPassword,
                code: transferCode || null,
              },
            );
            if (res.ok) router.refresh();
            return res;
          }}
        />
      )}

      <ConfirmAction
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t("detail.removeConfirmTitle")}
        description={t.rich("detail.removeConfirmDescription", {
          username: member.username,
          strong: (c) => <strong>{c}</strong>,
        })}
        confirmLabel={t("detail.removeConfirm")}
        successMessage={t("detail.removed")}
        onConfirm={async () => {
          const res = await gqlAction(
            `mutation($userId: ID!) { removeMember(userId: $userId) }`,
            { userId: member.userId },
          );
          if (res.ok) {
            router.push("/settings/members");
            router.refresh();
          }
          return res;
        }}
      />
    </div>
  );
}

function reachOf(
  role: TeamRoleDTO | null,
  tree: ScopeTreeTeam[],
): ScopeSelection {
  if (!role?.scope) return everythingSelection(tree);
  return {
    teamIds: [],
    projectIds: role.scope.projectIds,
    folderIds: role.scope.folderIds,
    appIds: role.scope.appIds,
  };
}

function effectiveCapabilities(role: TeamRoleDTO | null): Capability[] {
  if (!role) return ["view"];
  return role.scope
    ? boundedBy(role.capabilities, PROJECT_SCOPED_CAPABILITIES)
    : role.capabilities;
}

function coversRoleReach(
  selection: ScopeSelection,
  role: TeamRoleDTO | null,
  tree: ScopeTreeTeam[],
): boolean {
  if (!role?.scope) return coversEverything(tree, selection);
  const picked = new Set(tickedIds(selection));
  return scopeIds(role.scope).every((id) => picked.has(id));
}

const scopeIds = (scope: {
  projectIds: string[];
  environmentIds: string[];
  folderIds: string[];
  appIds: string[];
}) => [
  ...scope.projectIds,
  ...scope.environmentIds,
  ...scope.folderIds,
  ...scope.appIds,
];

const tickedIds = (s: ScopeSelection) => [
  ...s.projectIds,
  ...s.folderIds,
  ...s.appIds,
];

function union(a: ScopeSelection, b: ScopeSelection): ScopeSelection {
  const merge = (x: string[], y: string[]) => [...new Set([...x, ...y])];
  return {
    teamIds: [],
    projectIds: merge(a.projectIds, b.projectIds),
    folderIds: merge(a.folderIds, b.folderIds),
    appIds: merge(a.appIds, b.appIds),
  };
}

function subtract(a: ScopeSelection, b: ScopeSelection): ScopeSelection {
  const less = (x: string[], y: string[]) => x.filter((id) => !y.includes(id));
  return {
    teamIds: [],
    projectIds: less(a.projectIds, b.projectIds),
    folderIds: less(a.folderIds, b.folderIds),
    appIds: less(a.appIds, b.appIds),
  };
}

function toSelection(nodes: UserTeamAccessDTO["nodes"]): ScopeSelection {
  return {
    teamIds: [],
    projectIds: nodes.filter((n) => n.kind === "project").map((n) => n.nodeId),
    folderIds: nodes.filter((n) => n.kind === "folder").map((n) => n.nodeId),
    appIds: nodes.filter((n) => n.kind === "app").map((n) => n.nodeId),
  };
}

export interface NodeGroup {
  capabilities: Capability[];
  nodeIds: string[];
}

export function groupNodes(nodes: UserTeamAccessDTO["nodes"]): NodeGroup[] {
  const by = new Map<string, NodeGroup>();
  for (const n of nodes) {
    const key = [...n.capabilities].sort().join(",");
    const g = by.get(key) ?? { capabilities: n.capabilities, nodeIds: [] };
    g.nodeIds.push(n.nodeId);
    by.set(key, g);
  }
  return [...by.values()];
}

export function buildGrants(
  selection: ScopeSelection,
  groups: NodeGroup[],
  authored: Capability[],
  capsEdited: boolean,
): {
  projectIds: string[];
  folderIds: string[];
  appIds: string[];
  capabilities: Capability[];
}[] {
  const setOf = new Map(groups.flatMap((g) => g.nodeIds.map((id) => [id, g])));
  const kinds: [UserTeamAccessDTO["nodes"][number]["kind"], string[]][] = [
    ["project", selection.projectIds],
    ["folder", selection.folderIds],
    ["app", selection.appIds],
  ];
  const out = new Map<
    string,
    {
      projectIds: string[];
      folderIds: string[];
      appIds: string[];
      capabilities: Capability[];
    }
  >();
  for (const [kind, ids] of kinds) {
    for (const id of ids) {
      const own = setOf.get(id)?.capabilities;
      const caps = own && !capsEdited ? own : authored;
      const key = [...caps].sort().join(",");
      const entry = out.get(key) ?? {
        projectIds: [],
        folderIds: [],
        appIds: [],
        capabilities: caps,
      };
      if (kind === "project") entry.projectIds.push(id);
      else if (kind === "folder") entry.folderIds.push(id);
      else entry.appIds.push(id);
      out.set(key, entry);
    }
  }
  return [...out.values()];
}

export function savedGroups(
  targets: ReturnType<typeof buildGrants>,
): NodeGroup[] {
  return targets.map((g) => ({
    capabilities: g.capabilities,
    nodeIds: [...g.projectIds, ...g.folderIds, ...g.appIds],
  }));
}

function sameSelection(a: ScopeSelection, b: ScopeSelection): boolean {
  const same = (x: string[], y: string[]) =>
    x.length === y.length && [...x].sort().join() === [...y].sort().join();
  return (
    same(a.projectIds, b.projectIds) &&
    same(a.folderIds, b.folderIds) &&
    same(a.appIds, b.appIds)
  );
}

const SKELETON_ROLES: TeamRoleDTO[] = [
  ["Owner", "Full access to the team, members and settings."],
  ["Member", "Deploys and manages apps, no team settings."],
  ["Viewer", "Sees everything, changes nothing."],
].map(([name, description]) => ({
  id: name,
  name,
  description,
  builtinKey: null,
  capabilities: [],
  extensionPermissions: [],
  requireTwoFactor: false,
  memberCount: 0,
  modified: false,
  locked: false,
  scope: null,
  createdAt: "",
}));

/** Another member of the team, opened by an owner: the page's usual shape. */
export function MemberDetailSkeleton({
  activity,
}: {
  activity: React.ReactNode;
}) {
  return (
    <MemberDetailTabs
      loading
      activity={activity}
      member={{
        userId: "",
        membershipId: "",
        username: "username",
        name: "username",
        role: "member",
        roleId: null,
        roleName: "Member",
        roleScoped: false,
        capabilities: [],
        accessDelta: null,
        tokenCount: 0,
        agentCount: 0,
        isPrimaryOwner: false,
        isInstanceAdmin: false,
        avatarColor: "",
        avatarUrl: null,
        createdAt: "",
      }}
      access={{
        teamId: "",
        teamName: "",
        roleId: "none",
        roleName: "Member",
        rank: "member",
        granular: false,
        baseCapabilities: PARTIAL_CAPABILITIES,
        customCapabilities: false,
        nodes: [],
        isFounder: false,
      }}
      roles={SKELETON_ROLES}
      tree={[]}
      canAssignOwner
      isSelf={false}
      canManageAccount
      viewerIsPrimaryOwner={false}
      viewerTwoFactorEnabled={false}
    />
  );
}
