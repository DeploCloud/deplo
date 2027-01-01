"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Check, Lock, Fingerprint } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Bone, InputBone } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  PARTIAL_CAPABILITIES,
  PermissionPicker,
  sameNames,
} from "@/components/settings/permission-picker";
import { gqlAction } from "@/lib/graphql-client";
import { useSaveBarSection } from "@/components/shared/save-bar/save-bar";
import { rebaseFields } from "@/components/shared/save-bar/draft-model";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import { PROJECT_SCOPED_CAPABILITIES } from "@/lib/membership-shared";
import { ScopePicker } from "@/components/settings/tokens/scope-picker/picker";
import {
  coversEverything,
  everythingSelection,
  sameSelection,
  type ScopeSelection,
} from "@/components/settings/tokens/scope-picker/selection";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import { sameCapabilities } from "@/lib/membership-shared";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";
import type { ExtensionPermissionGroup } from "@/lib/data/roles/extension-grants";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";
import { RoleActions } from "./role-actions";
import { RoleSummary } from "./role-summary";
import { toSelection, scopeInput, describeScope } from "./role-scope";

export function RoleEditor({
  mode,
  role,
  basedOn,
  canManage,
  tree,
  extensions = [],
  loading = false,
}: {
  extensions?: ExtensionPermissionGroup[];
  loading?: boolean;
  mode: "create" | "edit";
  role?: TeamRoleDTO;
  basedOn?: TeamRoleDTO | null;
  canManage: boolean;
  tree: ScopeTreeTeam[];
}) {
  const t = useTranslations("members");
  const f = useFormats();
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const initial = React.useMemo(
    () => ({
      name:
        role?.name ??
        (basedOn ? t("roles.editor.copyName", { name: basedOn.name }) : ""),
      description: role?.description ?? basedOn?.description ?? "",
      capabilities:
        role?.capabilities ??
        basedOn?.capabilities ??
        (loading && mode === "edit"
          ? PARTIAL_CAPABILITIES
          : ["view" as Capability]),
      // A role the team creates starts without function permissions, even copied from another.
      extensionPermissions: role?.extensionPermissions ?? [],
      requireTwoFactor:
        role?.requireTwoFactor ?? basedOn?.requireTwoFactor ?? false,
      scope:
        (role?.scope ?? basedOn?.scope ?? null) != null
          ? toSelection(role?.scope ?? basedOn?.scope ?? null)
          : everythingSelection(tree),
    }),
    [role, basedOn, tree, loading, mode, t],
  );

  const [baseline, setBaseline] = React.useState(initial);
  const [seenInitial, setSeenInitial] = React.useState(initial);
  const [name, setName] = React.useState(initial.name);
  const [description, setDescription] = React.useState(initial.description);
  const [caps, setCaps] = React.useState<Capability[]>(initial.capabilities);
  const [extPerms, setExtPerms] = React.useState<string[]>(
    initial.extensionPermissions,
  );
  const [twoFactor, setTwoFactor] = React.useState(initial.requireTwoFactor);
  const [scope, setScope] = React.useState<ScopeSelection>(initial.scope);
  if (seenInitial !== initial) {
    const next = rebaseFields(
      {
        name,
        description,
        capabilities: caps,
        extensionPermissions: extPerms,
        requireTwoFactor: twoFactor,
        scope,
      },
      baseline,
      initial,
    );
    setSeenInitial(initial);
    setBaseline(initial);
    setName(next.name);
    setDescription(next.description);
    setCaps(next.capabilities);
    setExtPerms(next.extensionPermissions);
    setTwoFactor(next.requireTwoFactor);
    setScope(next.scope);
  }

  const locked = role?.locked ?? false;
  const readOnly = locked || !canManage;
  const ticked =
    scope.projectIds.length +
    (scope.environmentIds?.length ?? 0) +
    scope.folderIds.length +
    scope.appIds.length;
  const scoped = !coversEverything(tree, scope);
  const mutedCaps = React.useMemo(
    () =>
      scoped
        ? ALL_CAPABILITIES.filter(
            (c) => !PROJECT_SCOPED_CAPABILITIES.includes(c),
          )
        : [],
    [scoped],
  );
  // A limited role keeps resource reach only, like its project-scoped capabilities.
  const mutedExt = React.useMemo(
    () =>
      scoped
        ? extensions.flatMap((g) =>
            g.permissions.filter((p) => p.reach === "team").map((p) => p.name),
          )
        : [],
    [scoped, extensions],
  );
  const outOfScope =
    caps.filter((c) => mutedCaps.includes(c)).length +
    extPerms.filter((n) => mutedExt.includes(n)).length;
  const dirty =
    name !== baseline.name ||
    description !== baseline.description ||
    twoFactor !== baseline.requireTwoFactor ||
    !sameCapabilities(caps, baseline.capabilities) ||
    !sameNames(extPerms, baseline.extensionPermissions) ||
    !sameSelection(scope, baseline.scope);

  useSaveBarSection({
    dirty: mode === "edit" && !readOnly && dirty,
    problem: name.trim() ? null : t("roles.editor.needsName"),
    anchor: "role-name",
    discard: () => {
      setName(baseline.name);
      setDescription(baseline.description);
      setCaps(baseline.capabilities);
      setExtPerms(baseline.extensionPermissions);
      setTwoFactor(baseline.requireTwoFactor);
      setScope(baseline.scope);
    },
    save: async () => {
      const res = await gqlAction(
        `mutation($input: UpdateRoleInput!) { updateRole(input: $input) }`,
        {
          input: {
            id: role!.id,
            name,
            description,
            capabilities: caps,
            extensionPermissions: extPerms,
            requireTwoFactor: twoFactor,
            scope: scoped ? scopeInput(scope) : undefined,
            clearScope: !scoped,
          },
        },
      );
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      setBaseline({
        name,
        description,
        capabilities: caps,
        extensionPermissions: extPerms,
        requireTwoFactor: twoFactor,
        scope,
      });
      return true;
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode !== "create" || readOnly || !name.trim()) return;
    startTransition(async () => {
      const res = await gqlAction<
        { createRole: { id: string } },
        { id: string }
      >(
        `mutation($input: CreateRoleInput!) { createRole(input: $input) { id } }`,
        {
          input: {
            name,
            description,
            capabilities: caps,
            extensionPermissions: extPerms,
            requireTwoFactor: twoFactor,
            scope: scoped ? scopeInput(scope) : null,
          },
        },
        (d) => d.createRole,
      );
      if (res.ok && res.data) {
        toast.success(t("roles.editor.created", { name: name.trim() }));
        router.push(`/settings/roles/${res.data.id}`);
        router.refresh();
      } else if (!res.ok) {
        toast.error(res.error);
      }
    });
  }

  return (
    <form
      className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]"
      onSubmit={submit}
      aria-busy={loading || undefined}
    >
      <div className="space-y-4">
        {locked && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-600 dark:text-amber-400">
            <Lock className="mt-0.5 size-4 shrink-0" />
            <p>{t("roles.editor.ownerLocked")}</p>
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t("roles.editor.details")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2">
              <FieldLabel
                htmlFor="role-name"
                info={t("roles.editor.nameInfo")}
                docs="roles.build"
              >
                {t("roles.editor.name")}
              </FieldLabel>
              {loading ? (
                <InputBone value={t("roles.editor.namePlaceholder")} />
              ) : (
                <Input
                  id="role-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("roles.editor.namePlaceholder")}
                  maxLength={40}
                  disabled={readOnly}
                  autoFocus={mode === "create"}
                />
              )}
            </div>
            <div className="grid gap-2">
              <FieldLabel
                htmlFor="role-description"
                info={t("roles.editor.descriptionInfo")}
                docs="roles.build"
              >
                {t("roles.editor.description")}
              </FieldLabel>
              {loading ? (
                <InputBone value={t("roles.editor.descriptionPlaceholder")} />
              ) : (
                <Input
                  id="role-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t("roles.editor.descriptionPlaceholder")}
                  maxLength={160}
                  disabled={readOnly}
                />
              )}
            </div>
            <div className="flex items-start justify-between gap-3 rounded-xl border border-border p-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <Fingerprint className="size-4 text-muted-foreground" />
                  {t("requireTwoFactor")}
                </p>
                <p className="mt-1 text-xs leading-snug text-balance text-muted-foreground">
                  {t("roles.editor.twoFactorHint")}
                </p>
              </div>
              <Bone box loading={loading} className="rounded-full">
                <Switch
                  checked={twoFactor}
                  disabled={readOnly}
                  onCheckedChange={setTwoFactor}
                  aria-label={t("requireTwoFactor")}
                />
              </Bone>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <ScopePicker
              tree={tree}
              selection={scope}
              onChange={setScope}
              disabled={readOnly}
              teamPickable={false}
              info={t("roles.editor.scopeInfo")}
              docs="roles.build"
              emptyNote={t("roles.editor.scopeEmpty")}
              loading={loading}
            />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <PermissionPicker
              collapsible
              loading={loading}
              capabilities={caps}
              onChange={setCaps}
              disabled={readOnly}
              muted={
                mutedCaps.length > 0
                  ? {
                      caps: mutedCaps,
                      reason: t("roles.editor.mutedReason"),
                    }
                  : undefined
              }
              extensions={
                extensions.length
                  ? {
                      groups: extensions,
                      granted: extPerms,
                      onChange: setExtPerms,
                      muted: mutedExt,
                    }
                  : undefined
              }
            />
          </CardContent>
        </Card>
      </div>

      <RoleSummary
        mode={mode}
        role={role}
        basedOn={basedOn}
        name={name}
        caps={caps}
        extensions={extensions}
        extPerms={extPerms}
        access={
          !scoped
            ? t("roles.editor.wholeTeam")
            : ticked === 0
              ? t("roles.editor.nothing")
              : describeScope(scope, t, f)
        }
        outOfScope={outOfScope}
        twoFactor={twoFactor}
        loading={loading}
      >
        {!readOnly && mode === "create" && (
          <Bone box loading={loading} className="w-full">
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={pending || !name.trim()}
            >
              {pending ? (
                <Spinner className="size-4" />
              ) : (
                <Check className="size-4" />
              )}
              {t("roles.editor.create")}
            </Button>
          </Bone>
        )}
        {mode === "edit" && role && (
          <RoleActions role={role} canManage={canManage} />
        )}
      </RoleSummary>
    </form>
  );
}
