"use client";

import { Server as ServerIcon, Variable } from "lucide-react";
import { useTranslations } from "next-intl";

import { BuildConfigFields } from "@/components/apps/build-config-fields";
import { PortInput } from "@/components/apps/port-input";
import {
  GitDeployOptions,
  type GitDeployOptionsValue,
} from "@/components/apps/git-deploy-options";
import { RootDirectoryFields } from "@/components/apps/settings/root-directory-fields";
import type { DraftEnvRow } from "@/components/apps/wizard/env-draft-dialog";
import {
  AdvancedSection,
  AdvancedGroup,
} from "@/components/apps/wizard/advanced-section";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { LintDiagnostic } from "@/lib/deploy/compose-lint/diagnostics";
import type { DeploySource } from "@/lib/types/app";
import type { BuildConfig } from "@/lib/types/build";
import { serverLabel } from "@/lib/utils";

import { ComposeSummary } from "./compose-summary";
import type { WizardBuildServer, WizardServer } from "./types";

const AUTO_BUILD_SERVER = "__auto__";

export function WizardAdvanced({
  servers,
  serverChoice,
  serverId,
  setServerId,
  buildServers,
  buildServerId,
  setBuildServerId,
  envRows,
  sharedIds,
  onEditEnv,
  source,
  useCompose,
  templateCompose,
  buildsImage,
  usesGit,
  build,
  onBuildChange,
  gitOptions,
  setGitOptions,
  storeManaged,
  composeServices,
  composeDiags,
  onOpenCompose,
  composeUpArgs,
  setComposeUpArgs,
  composeArgsProblem,
}: {
  servers: WizardServer[];
  serverChoice: boolean;
  serverId: string;
  setServerId: (value: string) => void;
  buildServers: WizardBuildServer[];
  buildServerId: string | null;
  setBuildServerId: (value: string | null) => void;
  envRows: DraftEnvRow[];
  sharedIds: string[];
  onEditEnv: () => void;
  source: DeploySource | null;
  useCompose: boolean;
  templateCompose: boolean;
  storeManaged: boolean;
  buildsImage: boolean;
  usesGit: boolean;
  build: BuildConfig;
  onBuildChange: (next: BuildConfig) => void;
  gitOptions: GitDeployOptionsValue;
  setGitOptions: (value: GitDeployOptionsValue) => void;
  composeServices: string[];
  composeDiags: LintDiagnostic[];
  onOpenCompose: () => void;
  composeUpArgs: string;
  setComposeUpArgs: (value: string) => void;
  composeArgsProblem: string | null;
}) {
  const t = useTranslations("newApp");
  const selectedServer = servers.find((s) => s.id === serverId);

  return (
    <AdvancedSection
      summary={selectedServer ? serverLabel(selectedServer) : undefined}
    >
      {serverChoice && (
        <AdvancedGroup title={t("advanced.deployTo")}>
          <Select value={serverId} onValueChange={setServerId}>
            <SelectTrigger>
              <SelectValue placeholder={t("advanced.selectServer")} />
            </SelectTrigger>
            <SelectContent>
              {servers.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  <span className="flex items-center gap-2">
                    <ServerIcon className="size-4 text-muted-foreground" />
                    {serverLabel(s)}
                    <ServerRoleHint isDeploHost={s.isDeploHost} />
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </AdvancedGroup>
      )}

      <AdvancedGroup title={t("env.title")}>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {envRows.length + sharedIds.length === 0
              ? t("advanced.envNone")
              : t("advanced.envCount", {
                  typed: envRows.length,
                  shared: sharedIds.length,
                })}
          </p>
          <Button type="button" variant="outline" onClick={onEditEnv}>
            <Variable className="size-4" />
            {t("advanced.editVariables")}
          </Button>
        </div>
      </AdvancedGroup>

      {source === "docker-image" && !useCompose && (
        <AdvancedGroup title={t("advanced.port")}>
          <FieldLabel
            htmlFor="image-port"
            info={t("advanced.portInfo")}
            docs="build.port"
          >
            {t("advanced.containerPort")}
          </FieldLabel>
          <PortInput
            id="image-port"
            port={build.port}
            onPortChange={(port) => onBuildChange({ ...build, port })}
          />
        </AdvancedGroup>
      )}

      {buildsImage && (
        <>
          <BuildConfigFields
            build={build}
            onBuildChange={onBuildChange}
            commands={!usesGit}
          />
          <AdvancedGroup title={t("advanced.buildPath")}>
            <RootDirectoryFields build={build} onBuildChange={onBuildChange} />
          </AdvancedGroup>
          {serverChoice && (
            <AdvancedGroup title={t("advanced.buildOn")}>
              <Select
                value={buildServerId ?? AUTO_BUILD_SERVER}
                onValueChange={(v) =>
                  setBuildServerId(v === AUTO_BUILD_SERVER ? null : v)
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_BUILD_SERVER}>
                    {t("automatic")}
                  </SelectItem>
                  {buildServers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      <span className="flex items-center gap-2">
                        <ServerIcon className="size-4 text-muted-foreground" />
                        {s.name}
                        <ServerRoleHint isDeploHost={s.isDeploHost} />
                        {s.buildOnly && (
                          <Badge variant="outline">
                            {t("advanced.buildServer")}
                          </Badge>
                        )}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </AdvancedGroup>
          )}
        </>
      )}

      {usesGit && (
        <AdvancedGroup title={t("advanced.git")}>
          <GitDeployOptions value={gitOptions} onChange={setGitOptions} />
        </AdvancedGroup>
      )}

      {templateCompose && (
        <AdvancedGroup title={t("advanced.compose")}>
          <ComposeSummary
            services={composeServices}
            diagnostics={composeDiags}
            onOpen={onOpenCompose}
          />
        </AdvancedGroup>
      )}

      {useCompose && !storeManaged && (
        <AdvancedGroup title={t("advanced.extraFlags")}>
          <Input
            id="compose-up-args"
            value={composeUpArgs}
            onChange={(e) => setComposeUpArgs(e.target.value)}
            placeholder={t("advanced.extraFlagsPlaceholder")}
            className="font-mono text-sm"
            aria-invalid={Boolean(composeArgsProblem)}
          />
          {composeArgsProblem && (
            <p className="mt-1 text-xs text-destructive">
              {composeArgsProblem}
            </p>
          )}
        </AdvancedGroup>
      )}
    </AdvancedSection>
  );
}
