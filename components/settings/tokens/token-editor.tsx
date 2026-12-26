"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  Check,
  Trash2,
  ShieldAlert,
  FolderTree,
  RefreshCw,
  ServerCog,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Bone, InputBone } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { PermissionPicker } from "@/components/settings/permission-picker";
import { ScopePicker } from "@/components/settings/tokens/scope-picker/picker";
import type { ScopeSelection } from "@/components/settings/tokens/scope-picker/selection";
import { TokenCreated } from "@/components/settings/tokens/token-created";
import { revokeDescription } from "@/components/settings/tokens/revoke-copy";
import { RerollTokenDialog } from "@/components/settings/tokens/reroll-token-dialog";
import {
  TOKEN_EXPIRY_CHOICES,
  expiresAtFor,
} from "@/components/settings/tokens/token-expiry";
import {
  scopeCounts,
  scopeLabel,
  type ScopeWords,
} from "@/components/settings/tokens/scope-label";
import { gqlAction } from "@/lib/graphql-client";
import { useSaveBarSection } from "@/components/shared/save-bar/save-bar";
import { rebaseFields } from "@/components/shared/save-bar/draft-model";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import { CAPABILITY_CATEGORIES, CAPABILITY_META } from "@/lib/capabilities";
import { sameCapabilities } from "@/lib/membership-shared";
import {
  TOKEN_PRESETS,
  presetIdFor,
  type TokenPreset,
} from "@/lib/token-presets";
import type { ApiTokenDTO } from "@/lib/data/tokens/listing";
import type {
  ScopeTreeFolder,
  ScopeTreeTeam,
} from "@/lib/data/tokens/scope-tree";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

const CUSTOM = "custom";

export function TokenEditor({
  mode,
  token,
  preset,
  tree,
  activeTeamId,
  canGrantInstanceAdmin,
  publicUrl,
  loading = false,
}: {
  loading?: boolean;
  mode: "create" | "edit";
  token?: ApiTokenDTO;
  activeTeamId: string;
  preset?: TokenPreset | null;
  tree: ScopeTreeTeam[];
  canGrantInstanceAdmin: boolean;
  publicUrl: string;
}) {
  const t = useTranslations("tokens.editor");
  const ts = useTranslations("tokens.scope");
  const tl = useTranslations("tokens.list");
  const tp = useTranslations("tokens.presets");
  const tr = useTranslations("tokens.revoke");
  const tcat = useTranslations("permissions.categories");
  const f = useFormats();
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [revokeOpen, setRevokeOpen] = React.useState(false);
  const [rerollOpen, setRerollOpen] = React.useState(false);
  const [created, setCreated] = React.useState<string | null>(null);
  const [rerolled, setRerolled] = React.useState(false);

  const initial = React.useMemo(
    () => ({
      name: token?.name ?? "",
      capabilities:
        token?.capabilities ??
        preset?.capabilities ??
        (loading && mode === "edit"
          ? ALL_CAPABILITIES
          : (["view"] as Capability[])),
      scope: {
        teamIds: token?.teamIds ?? [],
        projectIds: token?.projectIds ?? [],
        folderIds: token?.folderIds ?? [],
        appIds: token?.appIds ?? [],
      } as ScopeSelection,
      instanceAdmin: token?.instanceAdmin ?? false,
      expiry: token ? "keep" : "90",
    }),
    [token, preset, loading, mode],
  );

  const [baseline, setBaseline] = React.useState(initial);
  const [seenInitial, setSeenInitial] = React.useState(initial);
  const [name, setName] = React.useState(initial.name);
  const [caps, setCaps] = React.useState<Capability[]>(initial.capabilities);
  const [scope, setScope] = React.useState<ScopeSelection>(initial.scope);
  const [instanceAdmin, setInstanceAdmin] = React.useState(
    initial.instanceAdmin,
  );
  const [expiry, setExpiry] = React.useState<string>(initial.expiry);
  if (seenInitial !== initial) {
    const next = rebaseFields(
      { name, capabilities: caps, scope, instanceAdmin, expiry },
      baseline,
      initial,
    );
    setSeenInitial(initial);
    setBaseline(initial);
    setName(next.name);
    setCaps(next.capabilities);
    setScope(next.scope);
    setInstanceAdmin(next.instanceAdmin);
    setExpiry(next.expiry);
  }

  const revokeCopy = {
    teams: token?.teamsReached ?? [],
    activeTeamId,
    scoped: token?.scoped ?? false,
  };
  const picked =
    scope.teamIds.length +
    scope.projectIds.length +
    scope.folderIds.length +
    scope.appIds.length;
  const scoped = picked > 0;
  // Everything it was limited to is gone: saved with no pick it would reach everything instead.
  const emptied = !!token && !scoped && scopeLabel(ts, token).empty;
  const presetName = (c: Capability[]) => {
    const id = presetIdFor(c);
    return id ? tp(`${id}.name`) : null;
  };
  const granted = caps.filter((c) => c !== "view").length;
  const sensitive = caps.filter((c) => CAPABILITY_META[c].sensitive).length;
  const dirty =
    name !== baseline.name ||
    expiry !== baseline.expiry ||
    instanceAdmin !== baseline.instanceAdmin ||
    !sameScope(scope, baseline.scope) ||
    !sameCapabilities(caps, baseline.capabilities);

  function changeScope(next: ScopeSelection) {
    if (
      next.teamIds.length +
        next.projectIds.length +
        next.folderIds.length +
        next.appIds.length >
      0
    )
      setInstanceAdmin(false);
    setScope(next);
  }

  const scopeText = emptied
    ? ts("nothingLeft")
    : describeScope(ts, scope, tree);

  const input = {
    name,
    capabilities: caps,
    teamIds: scope.teamIds,
    projectIds: scope.projectIds,
    folderIds: scope.folderIds,
    appIds: scope.appIds,
    instanceAdmin,
    expiresAt: expiresAtFor(expiry),
  };

  useSaveBarSection({
    dirty: mode === "edit" && dirty,
    problem: !name.trim()
      ? t("nameRequired")
      : emptied
        ? tl("emptyScopeHint")
        : null,
    anchor: name.trim() ? "token-access" : "token-name",
    discard: () => {
      setName(baseline.name);
      setCaps(baseline.capabilities);
      setScope(baseline.scope);
      setInstanceAdmin(baseline.instanceAdmin);
      setExpiry(baseline.expiry);
    },
    save: async () => {
      const res = await gqlAction(
        `mutation($input: UpdateTokenInput!) { updateToken(input: $input) }`,
        { input: { ...input, id: token!.id } },
      );
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      setBaseline({
        ...baseline,
        name,
        capabilities: caps,
        scope,
        instanceAdmin,
        expiry,
      });
      return true;
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode !== "create" || !name.trim()) return;
    startTransition(async () => {
      const res = await gqlAction<
        { createToken: { raw: string } },
        { raw: string }
      >(
        `mutation($input: CreateTokenInput!) { createToken(input: $input) { raw } }`,
        { input },
        (d) => d.createToken,
      );
      if (res.ok && res.data) {
        setCreated(res.data.raw);
        router.refresh();
      } else if (!res.ok) {
        toast.error(res.error);
      }
    });
  }

  if (created)
    return (
      <TokenCreated
        title={rerolled ? t("rerolled") : undefined}
        raw={created}
        name={name.trim()}
        granted={granted}
        scope={scopeText}
        publicUrl={publicUrl}
      />
    );

  return (
    <form
      className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]"
      onSubmit={submit}
    >
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("details")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <FieldLabel
                htmlFor="token-name"
                info={t("nameInfo")}
                docs="tokens.overview"
              >
                {t("name")}
              </FieldLabel>
              {loading && mode === "edit" ? (
                <InputBone value={t("namePlaceholder")} />
              ) : (
                <Input
                  id="token-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("namePlaceholder")}
                  maxLength={40}
                  autoFocus={mode === "create" && !loading}
                />
              )}
            </div>

            <div className="space-y-2">
              <FieldLabel
                htmlFor="token-expiry"
                info={t("expiresInfo")}
                docs="tokens.expiry"
              >
                {t("expires")}
              </FieldLabel>
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger id="token-expiry" className="w-full">
                  {loading && mode === "edit" ? (
                    <Bone>{t("keepNoExpiry")}</Bone>
                  ) : (
                    <SelectValue />
                  )}
                </SelectTrigger>
                <SelectContent>
                  {mode === "edit" && (
                    <SelectItem value="keep">
                      {token?.expiresAt
                        ? t("keepDate", {
                            date: f.date(token.expiresAt),
                          })
                        : t("keepNoExpiry")}
                    </SelectItem>
                  )}
                  {TOKEN_EXPIRY_CHOICES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {t(`expiry.${choice.key}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {canGrantInstanceAdmin && (
              <div className="flex items-start justify-between gap-4 rounded-xl border border-border px-3 py-2.5">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <ServerCog className="size-3.5 text-muted-foreground" />
                    {t("instanceAdmin")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("instanceAdminHint")}
                  </p>
                  {scoped && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("instanceAdminScoped")}
                    </p>
                  )}
                </div>
                <Switch
                  checked={instanceAdmin}
                  onCheckedChange={setInstanceAdmin}
                  disabled={scoped}
                  aria-label={t("instanceAdmin")}
                />
              </div>
            )}
          </CardContent>
        </Card>

        <Card id="token-access">
          <CardContent className="pt-6">
            <ScopePicker
              tree={tree}
              selection={scope}
              onChange={changeScope}
              notice={emptied && tl("emptyScopeHint")}
              loading={loading}
            />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="space-y-2">
              <FieldLabel
                htmlFor="token-preset"
                info={t("templateInfo")}
                docs="tokens.capabilities"
              >
                {t("template")}
              </FieldLabel>
              <Select
                value={presetIdFor(caps) ?? CUSTOM}
                onValueChange={(id) => {
                  const next = TOKEN_PRESETS.find((p) => p.id === id);
                  if (next) setCaps(next.capabilities);
                }}
              >
                <SelectTrigger id="token-preset" className="w-full">
                  {loading ? <Bone>{t("custom")}</Bone> : <SelectValue />}
                </SelectTrigger>
                <SelectContent>
                  {TOKEN_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {tp(`${p.id}.name`)}
                    </SelectItem>
                  ))}
                  {presetIdFor(caps) ? null : (
                    <SelectItem value={CUSTOM} disabled>
                      {t("custom")}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <PermissionPicker
              loading={loading}
              capabilities={caps}
              onChange={setCaps}
              hint={t("permissionsHint")}
            />
          </CardContent>
        </Card>
      </div>

      <aside className="h-fit space-y-4 lg:sticky lg:top-20">
        <Card>
          <CardHeader>
            <CardTitle className="flex w-fit items-center gap-2 text-base">
              {t("summary")}
              <InfoTip content={t("summaryInfo")} docs="tokens.capabilities" />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="space-y-2.5 text-sm">
              <div className="flex items-center gap-3">
                <dt className="shrink-0 text-muted-foreground">{t("name")}</dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium">
                  {loading && mode === "edit" ? (
                    <Bone>{t("tokenName")}</Bone>
                  ) : (
                    name.trim() || "-"
                  )}
                </dd>
              </div>
              <div className="flex items-center gap-3">
                <dt className="shrink-0 text-muted-foreground">
                  {t("template")}
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium">
                  <Bone loading={loading}>
                    {presetName(caps) ?? t("custom")}
                  </Bone>
                </dd>
              </div>
              <div className="flex items-center gap-3">
                <dt className="shrink-0 text-muted-foreground">
                  {t("permissions")}
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                  <Bone loading={loading}>
                    {t("granted", {
                      granted,
                      total: ALL_CAPABILITIES.length - 1,
                    })}
                  </Bone>
                </dd>
              </div>
              {sensitive > 0 && (
                <div className="flex items-center gap-3">
                  <dt className="flex shrink-0 items-center gap-1 text-muted-foreground">
                    <ShieldAlert className="size-3.5 text-amber-500" />
                    {t("sensitive")}
                  </dt>
                  <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                    <Bone loading={loading}>{sensitive}</Bone>
                  </dd>
                </div>
              )}
              <div className="flex items-center gap-3">
                <dt className="shrink-0 text-muted-foreground">
                  {t("access")}
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium">
                  <Bone loading={loading}>{scopeText}</Bone>
                </dd>
              </div>
            </dl>

            <div className="space-y-1.5">
              {CAPABILITY_CATEGORIES.map((cat) => {
                const n = cat.caps.filter((c) => caps.includes(c)).length;
                return (
                  <div
                    key={cat.key}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span
                      className={
                        n === 0
                          ? "text-muted-foreground/60"
                          : "text-muted-foreground"
                      }
                    >
                      {tcat(`${cat.key}.label`)}
                    </span>
                    <Bone box loading={loading}>
                      <Badge
                        variant={n === 0 ? "muted" : "secondary"}
                        className="tabular-nums"
                      >
                        {n}/{cat.caps.length}
                      </Badge>
                    </Bone>
                  </div>
                );
              })}
            </div>

            {scoped && (
              <Badge
                variant="outline"
                className="w-full justify-center gap-1.5"
              >
                <FolderTree className="size-3" />
                {t("limited")}
              </Badge>
            )}
            {instanceAdmin && (
              <Badge
                variant="outline"
                className="w-full justify-center gap-1.5"
              >
                <ServerCog className="size-3" />
                {t("instanceAdmin")}
              </Badge>
            )}

            {mode === "create" && (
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
                {t("create")}
              </Button>
            )}

            {mode === "edit" && (
              <p className="text-xs text-muted-foreground">{t("nextCall")}</p>
            )}

            {mode === "edit" && token && !token.oauthClientName && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => setRerollOpen(true)}
              >
                <RefreshCw className="size-4" />
                {t("reroll")}
              </Button>
            )}

            {mode === "edit" && (
              <Button
                type="button"
                variant="outline"
                className="w-full text-destructive hover:text-destructive"
                onClick={() => setRevokeOpen(true)}
              >
                <Trash2 className="size-4" />
                {tr("action")}
              </Button>
            )}
          </CardContent>
        </Card>
      </aside>

      {mode === "edit" && token && !token.oauthClientName && (
        <RerollTokenDialog
          tokenId={token.id}
          tokenName={token.name}
          open={rerollOpen}
          onOpenChange={setRerollOpen}
          onRerolled={(raw) => {
            setRerolled(true);
            setCreated(raw);
            router.refresh();
          }}
        />
      )}

      {mode === "edit" && token && (
        <ConfirmAction
          open={revokeOpen}
          onOpenChange={setRevokeOpen}
          title={tr("title")}
          description={tr.rich("body", {
            name: token.name,
            strong: (c) => <strong>{c}</strong>,
          })}
          consequence={revokeDescription(tr, f, revokeCopy)}
          confirmLabel={tr("action")}
          successMessage={tr("done")}
          onConfirm={async () => {
            const res = await gqlAction(
              `mutation($id: ID!) { revokeToken(id: $id) }`,
              { id: token.id },
            );
            if (res.ok) {
              router.push("/settings/tokens");
              router.refresh();
            }
            return res;
          }}
        />
      )}
    </form>
  );
}

function sameScope(a: ScopeSelection, b: ScopeSelection): boolean {
  const eq = (x: string[], y: string[]) =>
    x.length === y.length && x.every((v) => y.includes(v));
  return (
    eq(a.teamIds, b.teamIds) &&
    eq(a.projectIds, b.projectIds) &&
    eq(a.folderIds, b.folderIds) &&
    eq(a.appIds, b.appIds)
  );
}

function describeScope(
  t: ScopeWords,
  scope: ScopeSelection,
  tree: ScopeTreeTeam[],
): string {
  const total =
    scope.teamIds.length +
    scope.projectIds.length +
    scope.folderIds.length +
    scope.appIds.length;
  if (total === 0) return t("everything");
  if (total === 1) {
    const only =
      scope.teamIds[0] ??
      scope.projectIds[0] ??
      scope.folderIds[0] ??
      scope.appIds[0];
    return nameOf(tree, only) ?? t("oneItem");
  }
  return scopeCounts(t, scope);
}

function nameOf(tree: ScopeTreeTeam[], id: string): string | null {
  const inFolder = (f: ScopeTreeFolder): string | null => {
    if (f.id === id) return f.name;
    return (
      f.apps.find((a) => a.id === id)?.name ??
      f.folders.reduce<string | null>((hit, c) => hit ?? inFolder(c), null)
    );
  };
  for (const t of tree) {
    if (t.id === id) return t.name;
    for (const p of t.projects) {
      if (p.id === id) return p.name;
      const inProject =
        p.apps.find((a) => a.id === id)?.name ??
        p.folders.reduce<string | null>((hit, f) => hit ?? inFolder(f), null);
      if (inProject) return inProject;
    }
    const inTeam =
      t.looseApps.find((a) => a.id === id)?.name ??
      t.folders.reduce<string | null>((hit, f) => hit ?? inFolder(f), null);
    if (inTeam) return inTeam;
  }
  return null;
}

/** The editor while its token and scope tree load; `mode` comes from the address. */
export function TokenEditorSkeleton({ mode }: { mode: "create" | "edit" }) {
  return (
    <TokenEditor
      mode={mode}
      tree={[]}
      activeTeamId=""
      canGrantInstanceAdmin
      publicUrl=""
      loading
    />
  );
}
