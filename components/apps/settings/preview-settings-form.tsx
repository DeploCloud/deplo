"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ChangedDot,
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { SettingRow } from "@/components/shared/setting-row";
import { useServerChoice } from "@/components/teams/team-plan";
import { gqlAction } from "@/lib/graphql-client";
import { ConsequenceNote } from "@/components/shared/confirm-action";
import { LoadingText } from "@/components/apps/settings/settings-loading";

export interface PreviewSettingsFormProps {
  appId: string;
  branch: string;
  enabled: boolean;
  baseDomain: string | null;
  https: boolean;
  maxActive: number;
  ttlDays: number;
  forkPolicy: string;
  serverId: string | null;
  autoDeploy: boolean;
  port: number | null;
  buildDrafts: boolean;
  comment: boolean;
  requiredLabels: string[];
  appServerId: string;
  appPort: number;
  servers: { id: string; name: string; isDeploHost: boolean }[];
  activeCount: number;
}

export function PreviewSettingsForm(props: PreviewSettingsFormProps) {
  const t = useTranslations("appSettings.previews");
  const tc = useTranslations("common");
  const tn = useTranslations("newApp.advanced");
  const offGate = useConfirmGate();
  const enabledDraft = useSavedDraft(props.enabled, {
    anchor: "preview-enabled",
    save: async (v) => {
      if (!v && props.activeCount > 0 && !(await offGate.ask())) return null;
      return gqlAction(
        `mutation ($appId: ID!, $input: AppPreviewSettingsInput!) {
          setAppPreviewSettings(id: $appId, input: $input)
        }`,
        { appId: props.appId, input: { enabled: v } },
      );
    },
  });
  const enabled = enabledDraft.value;

  const draft = useSavedDraft(
    {
      baseDomain: props.baseDomain ?? "",
      https: props.https,
      maxActive: String(props.maxActive),
      ttlDays: String(props.ttlDays),
      forkPolicy: props.forkPolicy,
      serverId: props.serverId ?? "",
      autoDeploy: props.autoDeploy,
      port: props.port ? String(props.port) : "",
      buildDrafts: props.buildDrafts,
      comment: props.comment,
      requiredLabels: props.requiredLabels.join("\n"),
    },
    {
      anchor: "preview-settings",
      save: (form) =>
        gqlAction(
          `mutation ($appId: ID!, $input: AppPreviewSettingsInput!) {
          setAppPreviewSettings(id: $appId, input: $input)
        }`,
          {
            appId: props.appId,
            input: {
              baseDomain: form.baseDomain.trim(),
              https: form.baseDomain.trim() !== "" && form.https,
              maxActive: Number(form.maxActive) || null,
              ttlDays: Number(form.ttlDays) || null,
              forkPolicy: form.forkPolicy,
              serverId: form.serverId,
              autoDeploy: form.autoDeploy,
              port: Number(form.port) || null,
              buildDrafts: form.buildDrafts,
              comment: form.comment,
              requiredLabels: form.requiredLabels.split("\n"),
            },
          },
        ),
    },
  );
  const form = draft.value;
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    draft.set((f) => ({ ...f, [k]: v }));
  const canHttps = form.baseDomain.trim() !== "";

  return (
    <div className="space-y-4">
      <Card id="preview-enabled">
        <CardContent className="pt-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-sm font-medium">
                {t("deployPullRequests")}
                <ChangedDot show={enabledDraft.dirty} />
              </p>
              <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
                {t.rich("intro", {
                  branch: () => (
                    <span className="font-mono">
                      <LoadingText>{props.branch}</LoadingText>
                    </span>
                  ),
                })}
              </p>
            </div>
            <Switch
              checked={enabled}
              onCheckedChange={enabledDraft.set}
              aria-label={t("deployPullRequests")}
            />
          </div>
        </CardContent>
      </Card>

      <fieldset disabled={!enabled} className="contents">
        <div className={enabled ? "space-y-4" : "space-y-4 opacity-50"}>
          <Card id="preview-settings">
            <CardHeader>
              <CardTitle className="flex w-fit items-center gap-2 text-base">
                {t("howBuilt")}
                <ChangedDot show={draft.dirty} />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-1.5">
                <FieldLabel
                  htmlFor="pv-domain"
                  info={t("domainInfo")}
                  docs="previews.settings"
                >
                  {t("domain")}
                </FieldLabel>
                <Input
                  id="pv-domain"
                  value={form.baseDomain}
                  onChange={(e) => set("baseDomain", e.target.value)}
                  placeholder="preview.example.com"
                  spellCheck={false}
                />
              </div>

              <SettingRow
                label="HTTPS"
                htmlFor="pv-https"
                info={t("httpsInfo")}
                docs="previews.settings"
              >
                <div className="flex items-center gap-3">
                  {!canHttps && (
                    <span className="text-xs text-muted-foreground">
                      {t("domainFirst")}
                    </span>
                  )}
                  <Switch
                    id="pv-https"
                    checked={canHttps && form.https}
                    onCheckedChange={(v) => set("https", v)}
                    disabled={!canHttps}
                  />
                </div>
              </SettingRow>

              <SettingRow
                label={t("rebuild")}
                htmlFor="pv-auto"
                info={t("rebuildInfo")}
                docs="previews.settings"
              >
                <Switch
                  id="pv-auto"
                  checked={form.autoDeploy}
                  onCheckedChange={(v) => set("autoDeploy", v)}
                />
              </SettingRow>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <FieldLabel
                    htmlFor="pv-max"
                    info={t("liveInfo")}
                    docs="previews.limit"
                  >
                    {t("live")}
                  </FieldLabel>
                  <Input
                    id="pv-max"
                    type="number"
                    min={1}
                    max={50}
                    value={form.maxActive}
                    onChange={(e) => set("maxActive", e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <FieldLabel
                    htmlFor="pv-port"
                    info={t("portInfo", { port: props.appPort })}
                    docs="previews.settings"
                  >
                    {tn("port")}
                  </FieldLabel>
                  <Input
                    id="pv-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={form.port}
                    onChange={(e) => set("port", e.target.value)}
                    placeholder={t("portPlaceholder", { port: props.appPort })}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <Accordion type="single" collapsible>
              <AccordionItem value="advanced" className="border-none">
                <AccordionTrigger className="px-6 text-sm hover:no-underline">
                  {tc("advanced")}
                </AccordionTrigger>
                <AccordionContent className="space-y-4 px-6 pb-6">
                  <div className="grid gap-1.5">
                    <FieldLabel
                      htmlFor="pv-labels"
                      info={t("labelsInfo")}
                      docs="previews.settings"
                    >
                      {t("labels")}
                    </FieldLabel>
                    <Textarea
                      id="pv-labels"
                      value={form.requiredLabels}
                      onChange={(e) => set("requiredLabels", e.target.value)}
                      placeholder={"preview\ndeploy-me"}
                      rows={3}
                      spellCheck={false}
                      className="font-mono text-sm"
                    />
                  </div>

                  <SettingRow
                    label={t("drafts")}
                    htmlFor="pv-drafts"
                    info={t("draftsInfo")}
                    docs="previews.settings"
                  >
                    <Switch
                      id="pv-drafts"
                      checked={form.buildDrafts}
                      onCheckedChange={(v) => set("buildDrafts", v)}
                    />
                  </SettingRow>

                  <SettingRow
                    label={t("comment")}
                    htmlFor="pv-comment"
                    info={t("commentInfo")}
                    docs="previews.settings"
                  >
                    <Switch
                      id="pv-comment"
                      checked={form.comment}
                      onCheckedChange={(v) => set("comment", v)}
                    />
                  </SettingRow>

                  <div className="grid gap-1.5">
                    <FieldLabel
                      htmlFor="pv-ttl"
                      info={t("ttlInfo")}
                      docs="previews.settings"
                    >
                      {t("ttl")}
                    </FieldLabel>
                    <Input
                      id="pv-ttl"
                      type="number"
                      min={1}
                      max={365}
                      value={form.ttlDays}
                      onChange={(e) => set("ttlDays", e.target.value)}
                    />
                  </div>

                  <div className="grid gap-1.5">
                    <FieldLabel
                      htmlFor="pv-fork"
                      info={t("forksInfo")}
                      docs="previews.forksAndSecrets"
                    >
                      {t("forks")}
                    </FieldLabel>
                    <Select
                      value={form.forkPolicy}
                      onValueChange={(v) => set("forkPolicy", v)}
                    >
                      <SelectTrigger id="pv-fork">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="approve">
                          {t("forkPolicy.approve")}
                        </SelectItem>
                        <SelectItem value="deny">
                          {t("forkPolicy.deny")}
                        </SelectItem>
                        <SelectItem value="allow">
                          {t("forkPolicy.allow")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <PreviewServerField
                    value={form.serverId}
                    onChange={(v) => set("serverId", v)}
                    servers={props.servers}
                    appServerId={props.appServerId}
                  />
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </Card>
        </div>
      </fieldset>

      <Dialog open={offGate.open} onOpenChange={(o) => !o && offGate.cancel()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("offTitle")}</DialogTitle>
            <DialogDescription className="mt-1">
              {t("offDescription")}
            </DialogDescription>
          </DialogHeader>
          <ConsequenceNote>
            {t("offConsequence", { count: props.activeCount })}
          </ConsequenceNote>
          <DialogFooter>
            <Button variant="outline" onClick={offGate.cancel}>
              {tc("cancel")}
            </Button>
            <Button variant="destructive" onClick={offGate.confirm}>
              {t("offConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function PreviewServerField({
  value,
  onChange,
  servers,
  appServerId,
}: {
  value: string;
  onChange: (serverId: string) => void;
} & Pick<PreviewSettingsFormProps, "servers" | "appServerId">) {
  const t = useTranslations("appSettings.previews");
  const ts = useTranslations("shared.serverMove");
  const serverName = servers.find((s) => s.id === appServerId)?.name ?? "";
  if (!useServerChoice()) return null;
  return (
    <div className="grid gap-1.5">
      <FieldLabel
        htmlFor="pv-server"
        info={t("serverInfo")}
        docs="previews.settings"
      >
        {ts("server")}
      </FieldLabel>
      <Select
        value={value || "__app__"}
        onValueChange={(v) => onChange(v === "__app__" ? "" : v)}
      >
        <SelectTrigger id="pv-server">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__app__">
            {serverName
              ? t("sameAsAppNamed", { server: serverName })
              : t("sameAsApp")}
          </SelectItem>
          {servers
            .filter((s) => s.id !== appServerId)
            .map((s) => (
              <SelectItem key={s.id} value={s.id}>
                <span className="flex items-center gap-2">
                  {s.name}
                  <ServerRoleHint isDeploHost={s.isDeploHost} />
                </span>
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </div>
  );
}
