"use client";

import { ArrowUpRight, Code, FileText, Rocket } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import {
  Tabs,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { useAppCan } from "@/components/apps/app-capabilities";
import { ComposeEditor } from "@/components/apps/compose-editor";
import { ComposeLintSummary } from "@/components/apps/compose-lint-summary";
import { FullComposeDialog } from "@/components/apps/full-compose-dialog";
import { ImageInput } from "@/components/apps/image-input";
import { GithubRepoPicker } from "@/components/apps/github-repo-picker";
import { GitSourcePicker } from "@/components/apps/git-source-picker";
import { UploadInput } from "@/components/apps/upload-input";
import { ChangedDot } from "@/components/shared/save-bar/save-bar";
import { CopyButton } from "@/components/shared/copy-button";
import { GitAccessNotice } from "@/components/shared/git-access-notice";
import type { DeploySource } from "@/lib/types/app";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { SOURCE_TABS } from "@/components/apps/source-tabs";
import { RootDirectoryFields } from "@/components/apps/settings/root-directory-fields";
import type {
  DeploymentSettings,
  DeploymentSettingsProps,
} from "./use-deployment-settings";

export function DeploySourceCard({
  settings,
  appId,
  source: initialSource,
  repo: initialRepo,
  upload: initialUpload,
  installations,
  connections,
  providers,
  isInstanceAdmin,
  webhook,
  repoAccess,
  cloneRefusal,
  connectionAccess,
  canManageGit,
  needsDedicatedIp,
}: DeploymentSettingsProps & { settings: DeploymentSettings }) {
  const t = useTranslations("appSettings.source");
  const tn = useTranslations("newApp");
  const tp = useTranslations("app.pages.pullRequests");
  const tr = useTranslations("app.redeploy");
  const {
    source,
    setSource,
    usesGithubApp,
    usesGitUrl,
    sourceDirty,
    setGhSelection,
    setGitValue,
    dockerImage,
    setDockerImage,
    compose,
    setCompose,
    composeDiags,
    setComposeDiags,
    deploySourceCardDirty,
    sourceProblem,
    pending,
    saveAndDeploy,
  } = settings;
  const canEdit = useAppCan("configure_apps");

  return (
    <Card id="deploy-source">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          <Code className="size-4 text-muted-foreground" />
          {t("title")}
          <InfoTip content={t("info")} docs="build.settings" />
          <ChangedDot show={deploySourceCardDirty} />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Tabs
          value={source}
          onValueChange={(v) => setSource(v as DeploySource)}
        >
          <UnderlineTabsList>
            {SOURCE_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <UnderlineTabsTrigger key={tab.id} value={tab.id}>
                  <Icon className="size-4" />
                  {tn(`sources.${tab.key}.label`)}
                </UnderlineTabsTrigger>
              );
            })}
          </UnderlineTabsList>
        </Tabs>

        <AnimatedHeight className="space-y-4" scroll={false}>
          {usesGithubApp && (
            <GithubRepoPicker
              key={settings.pickerKey}
              installations={installations}
              manageHref="/settings/git"
              onUsePublicUrl={() => setSource("git")}
              initial={
                initialSource === "github" && initialRepo
                  ? {
                      installationId: initialRepo.installationId,
                      fullName: initialRepo.repo,
                      branch: initialRepo.branch,
                    }
                  : undefined
              }
              onChange={setGhSelection}
            />
          )}

          {usesGitUrl && (
            <GitSourcePicker
              key={settings.pickerKey}
              connections={connections}
              providers={providers}
              isInstanceAdmin={isInstanceAdmin}
              initial={
                initialSource === "git" && initialRepo
                  ? {
                      connectionId: initialRepo.connectionId,
                      url: initialRepo.url,
                      repo: initialRepo.repo,
                      branch: initialRepo.branch,
                    }
                  : undefined
              }
              onChange={setGitValue}
            />
          )}

          {usesGithubApp &&
            !sourceDirty &&
            repoAccess &&
            repoAccess.missing.length > 0 && (
              <GitAccessNotice
                heading={tp("missingAccess")}
                items={repoAccess.missing}
                fix={
                  canManageGit
                    ? {
                        href: repoAccess.settingsUrl,
                        label: tp("updateOnGithub"),
                      }
                    : null
                }
              />
            )}
          {(usesGithubApp || usesGitUrl) && !sourceDirty && cloneRefusal && (
            <GitAccessNotice heading={t("willNotClone")} note={cloneRefusal} />
          )}

          {usesGitUrl && webhook?.applicable && !webhook.installed && (
            <div className="rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 p-3">
              <p className="text-xs font-medium">{t("webhookFailed")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {webhook.error || t("webhookHint")}
              </p>
              {connectionAccess.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {connectionAccess.map((r) => (
                    <li key={r.key} className="text-xs">
                      <span className="font-medium">{r.label}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        - {r.unlocks}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {webhook.url && (
                <div className="mt-2 flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2">
                  <code className="min-w-0 flex-1 font-mono text-xs leading-relaxed break-all">
                    {webhook.url}
                  </code>
                  <CopyButton
                    value={webhook.url}
                    className="shrink-0"
                    label={t("copyWebhook")}
                  />
                </div>
              )}
            </div>
          )}

          {source === "docker-image" && (
            <div className="space-y-2">
              <FieldLabel
                info={t.rich("imageInfo", {
                  code: (chunks) => <code className="font-mono">{chunks}</code>,
                })}
                docs="deploy.dockerImage"
              >
                {tn("sourceFields.imageLabel")}
              </FieldLabel>
              <ImageInput value={dockerImage} onChange={setDockerImage} />
            </div>
          )}

          {source === "upload" && (
            <UploadInput
              appId={appId}
              current={initialUpload}
              disabled={!canEdit}
            />
          )}

          {source === "compose" && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel
                  className="flex items-center gap-1.5"
                  info={t("composeInfo")}
                  docs="compose.overview"
                >
                  <FileText className="size-3.5" />
                  docker-compose.yml
                </FieldLabel>
                <FullComposeDialog appId={appId} />
              </div>
              <ComposeEditor
                value={compose}
                onChange={setCompose}
                onDiagnostics={setComposeDiags}
                readOnly={!canEdit}
                minHeight={340}
              />
              <ComposeLintSummary diagnostics={composeDiags} />
            </div>
          )}

          {needsDedicatedIp && source === initialSource && (
            <ComposePortsNeedAddress needsDedicatedIp={needsDedicatedIp} />
          )}

          {settings.rootCardVisible && (
            <RootDirectoryFields
              build={settings.build}
              onBuildChange={settings.setBuild}
              disabled={pending}
            />
          )}
        </AnimatedHeight>
      </CardContent>
      {(sourceProblem || source === "upload") && (
        <CardFooter className="justify-between border-t border-border pt-4">
          <p className="text-sm text-destructive">{sourceProblem}</p>
          {source === "upload" && (
            <Button
              onClick={saveAndDeploy}
              disabled={pending || !initialUpload || sourceDirty}
            >
              <Rocket className="size-4" />
              {tr("deploy")}
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}

/** A stack whose saved ports are not published: the same reason and upgrade link as Published ports. */
export function ComposePortsNeedAddress({
  needsDedicatedIp,
}: {
  needsDedicatedIp: { upgradeUrl: string | null };
}) {
  const t = useTranslations("appSettings.ports");
  const tr = useTranslations("teams.resources");
  return (
    <div className="flex items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">{t("needsDedicatedIp")}</p>
      {needsDedicatedIp.upgradeUrl && (
        <Button asChild variant="outline" size="sm">
          <a
            href={needsDedicatedIp.upgradeUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ArrowUpRight className="size-4" />
            {tr("upgrade")}
          </a>
        </Button>
      )}
    </div>
  );
}
