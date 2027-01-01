"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "@/lib/nav";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { RoleSelect } from "@/components/members/role-select";
import {
  PermissionPicker,
  sameNames,
} from "@/components/settings/permission-picker";
import { EmptyState } from "@/components/shared/empty-state";
import { ScopePicker } from "@/components/settings/tokens/scope-picker/picker";
import {
  sameSelection,
  type ScopeSelection,
} from "@/components/settings/tokens/scope-picker/selection";
import { gqlAction } from "@/lib/graphql-client";
import { useSaveBarSection } from "@/components/shared/save-bar/save-bar";
import { rebaseFields } from "@/components/shared/save-bar/draft-model";
import {
  NODE_GRANTABLE_CAPABILITIES,
  accessDelta,
  boundedBy,
  sameCapabilities,
} from "@/lib/membership-shared";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import type { MemberDTO } from "@/lib/data/members/roster";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import type { UserTeamAccessDTO } from "@/lib/data/users/access-read";
import type { ExtensionPermissionGroup } from "@/lib/data/roles/extension-grants";
import {
  buildGrants,
  coversRoleReach,
  effectiveCapabilities,
  groupNodes,
  hasPickableNodes,
  reachOf,
  savedGroups,
  scopeIds,
  subtract,
  tickedIds,
  toSelection,
  union,
} from "./access-selection";
import { RemoveMember, TransferOwnership } from "./member-danger-zone";
import { MemberHeader } from "./member-header";
import { MemberNothingToDoArt } from "@/components/art/access";

const TABS = ["permissions", "activity", "advanced"] as const;
type TabId = (typeof TABS)[number];

export function MemberDetailTabs({
  activity,
  member,
  access,
  roles,
  tree,
  extensions = [],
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
  extensions?: ExtensionPermissionGroup[];
  canAssignOwner: boolean;
  isSelf: boolean;
  canManageAccount: boolean;
  viewerIsPrimaryOwner: boolean;
  viewerTwoFactorEnabled: boolean;
}) {
  const t = useTranslations("members");
  const tc = useTranslations("common");
  const tp = useTranslations("permissions.caps");
  const params = useSearchParams();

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
      extensionPermissions: access.extensionPermissions,
      groups: groupNodes(access.nodes),
    }),
    [access, savedRole, tree],
  );

  // What was last saved: the props once a refresh lands, our own edit right after Save.
  const [baseline, setBaseline] = React.useState(initial);
  const [seenInitial, setSeenInitial] = React.useState(initial);
  const [roleId, setRoleId] = React.useState<string | null>(initial.roleId);
  const [selection, setSelection] = React.useState<ScopeSelection>(
    initial.selection,
  );
  const [caps, setCaps] = React.useState<Capability[]>(initial.capabilities);
  const [extPerms, setExtPerms] = React.useState<string[]>(
    initial.extensionPermissions,
  );
  if (seenInitial !== initial) {
    const next = rebaseFields(
      {
        ...baseline,
        roleId,
        selection,
        capabilities: caps,
        extensionPermissions: extPerms,
      },
      baseline,
      initial,
    );
    setSeenInitial(initial);
    setBaseline(initial);
    setRoleId(next.roleId);
    setSelection(next.selection);
    setCaps(next.capabilities);
    setExtPerms(next.extensionPermissions);
  }
  const teamReach = React.useMemo(
    () =>
      extensions.flatMap((g) =>
        g.permissions.filter((p) => p.reach === "team").map((p) => p.name),
      ),
    [extensions],
  );
  // A limited reach keeps only resource reach, as the server writes it.
  const roleExtension = (r: TeamRoleDTO | null) =>
    (r?.extensionPermissions ?? []).filter(
      (n) => !r?.scope || !teamReach.includes(n),
    );

  const role = roles.find((r) => r.id === roleId) ?? null;
  const roleReach = React.useMemo(() => reachOf(role, tree), [role, tree]);
  const roleCaps = React.useMemo(() => effectiveCapabilities(role), [role]);
  const reachEditable = (role?.scope?.environmentIds.length ?? 0) === 0;

  function pickRole(id: string) {
    const next = roles.find((r) => r.id === id) ?? null;
    setRoleId(id);
    setSelection(reachOf(next, tree));
    setCaps(effectiveCapabilities(next));
    setExtPerms(roleExtension(next));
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
    !sameCapabilities(caps, baseline.capabilities) ||
    !sameNames(extPerms, baseline.extensionPermissions);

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
  const nothingTicked = ticked.length === 0 && hasPickableNodes(tree);
  const nothingAllowed =
    (reachLimited ? onNodes : caps).filter((c) => c !== "view").length === 0 &&
    (reachLimited || extPerms.length === 0);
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
      setExtPerms(baseline.extensionPermissions);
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
            extensionPermissions: extPerms,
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
        extensionPermissions: extPerms,
        groups: savedGroups(targets),
      });
      return true;
    },
  });

  return (
    <div className="space-y-6">
      <MemberHeader
        member={member}
        delta={delta}
        roleName={role?.name ?? null}
        canManageAccount={canManageAccount}
        loading={loading}
      />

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
                  collapsible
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
                  extensions={
                    extensions.length
                      ? {
                          groups: extensions,
                          granted: extPerms,
                          onChange: setExtPerms,
                          muted: reachLimited ? teamReach : [],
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
            <TransferOwnership
              member={member}
              viewerTwoFactorEnabled={viewerTwoFactorEnabled}
            />
          )}

          {canRemove && <RemoveMember member={member} />}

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
    </div>
  );
}
