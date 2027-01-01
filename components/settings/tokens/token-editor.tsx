"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Check, ServerCog } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { FieldLabel } from "@/components/ui/info-tip";
import { PermissionPicker } from "@/components/settings/permission-picker";
import { ScopePicker } from "@/components/settings/tokens/scope-picker/picker";
import {
  sameSelection,
  type ScopeSelection,
} from "@/components/settings/tokens/scope-picker/selection";
import { TokenCreated } from "@/components/settings/tokens/token-created";
import {
  TOKEN_EXPIRY_CHOICES,
  expiresAtFor,
} from "@/components/settings/tokens/token-expiry";
import { scopeLabel } from "@/components/settings/tokens/scope-label";
import { gqlAction } from "@/lib/graphql-client";
import { useSaveBarSection } from "@/components/shared/save-bar/save-bar";
import { rebaseFields } from "@/components/shared/save-bar/draft-model";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import { sameCapabilities } from "@/lib/membership-shared";
import {
  TOKEN_PRESETS,
  presetIdFor,
  type TokenPreset,
} from "@/lib/token-presets";
import type { ApiTokenDTO } from "@/lib/data/tokens/listing";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";
import { TokenActions } from "./token-actions";
import { describeScope } from "./token-scope";
import { TokenSummary } from "./token-summary";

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
  const f = useFormats();
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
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
  const dirty =
    name !== baseline.name ||
    expiry !== baseline.expiry ||
    instanceAdmin !== baseline.instanceAdmin ||
    !sameSelection(scope, baseline.scope) ||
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
              collapsible
              loading={loading}
              capabilities={caps}
              onChange={setCaps}
              hint={t("permissionsHint")}
            />
          </CardContent>
        </Card>
      </div>

      <TokenSummary
        mode={mode}
        name={name}
        preset={presetName(caps)}
        caps={caps}
        access={scopeText}
        scoped={scoped}
        instanceAdmin={instanceAdmin}
        loading={loading}
      >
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
        {mode === "edit" && (
          <TokenActions
            token={token}
            activeTeamId={activeTeamId}
            onRerolled={(raw) => {
              setRerolled(true);
              setCreated(raw);
              router.refresh();
            }}
          />
        )}
      </TokenSummary>
    </form>
  );
}
