import "server-only";

import { blocker, type Note } from "../../migration/note";
import { sourceClient } from "../../migration/source";
import type { SourceCredential } from "../../migration/source";
import type { SourceApplication, SourceCompose } from "../../migration/model";
import {
  mapBuildSettings,
  mapPorts,
  unsupportedNotes,
} from "../../migration/map/app-settings";
import {
  cloneTarget,
  composeRegistryNotes,
  mapSource,
} from "../../migration/map/app-source";
import {
  adaptComposeForDeplo,
  retargetPlatformEnvFiles,
} from "../../migration/map/compose-adapt";
import {
  type ComposeRepoApp,
  composeBuildServices,
} from "../../migration/map/compose-read";
import { renameClashingServices } from "../../migration/map/compose-rename";
import type { MappedDomain } from "../../migration/map/domains";
import { renameHostTokens } from "../../migration/map/env";
import type { MappedMounts } from "../../migration/map/mounts";
import { composeNamesOnNetwork } from "../../deploy/compose-stack/compose-read";
import { composeHostPorts } from "../../deploy/compose-lint/host-ports";
import { canExposePorts, requireActiveTeamId } from "../../membership";
import type { BuildConfig } from "../../types/build";
import type { PublishedPort } from "../../types/container";
import { createApp } from "../apps/create";
import { namesTakenOnNetwork } from "../name-clash";
import {
  composeAdvice,
  composePlatform,
  composeServiceCount,
} from "./compose-notes";
import type { Report } from "./run-report";
import type { SourceService } from "./source-tree";
import { landGitConnection } from "./app-git";
import { landingServerId } from "./target-servers";
import { lines, reportText } from "../../migration/report-text";

export async function loadComposeText(
  c: SourceCredential,
  svc: SourceService,
  detail: SourceApplication & SourceCompose,
  name: string,
  report: Report,
): Promise<string | null> {
  const inline = (detail.composeFile ?? "").trim();
  const yamlText =
    inline || (await sourceClient(c).getResolvedCompose(svc.id)) || "";
  if (!yamlText.trim()) {
    await report.add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: name,
      outcome: "failed",
      targetKind: "app",
      // That panel keeps every stack's compose on the resource itself and has no resolved-file endpoint.
      message:
        sourceClient(c).platform === "coolify"
          ? reportText("compose.missingToken")
          : reportText("compose.missingGit"),
    });
    return null;
  }
  return yamlText;
}

export async function resolveAppSource(
  c: SourceCredential,
  svc: SourceService,
  detail: SourceApplication & SourceCompose,
  name: string,
  home: {
    environmentId: string | null;
    serverId: string | undefined;
    liveCopy?: boolean;
  },
  shape: {
    isCompose: boolean;
    yamlText: string;
    asRepoApp: ComposeRepoApp | null;
    repoTarget: ReturnType<typeof cloneTarget> | null;
    domains: { value: MappedDomain[] };
    mounts: { value: MappedMounts };
    env: { key: string; value: string }[];
  },
  notes: Note[],
) {
  const { isCompose, yamlText, asRepoApp, repoTarget, domains, mounts, env } =
    shape;
  let serviceRenames = new Map<string, string>();
  let source: Parameters<typeof createApp>[0]["source"] = "upload";
  let repo: Parameters<typeof createApp>[0]["repo"] = null;
  let dockerImage: string | null = null;
  let compose: string | null = null;
  let ports: PublishedPort[] = [];
  const build: Partial<BuildConfig> = {};

  if (asRepoApp && repoTarget) {
    source = repoTarget.provider === "github" ? "github" : "git";
    repo = repoTarget;
    build.buildMethod = "dockerfile";
    build.methodSettings = {
      dockerfilePath: asRepoApp.dockerfilePath ?? "Dockerfile",
      ...(asRepoApp.dockerContextPath
        ? { dockerContextPath: asRepoApp.dockerContextPath }
        : {}),
      ...(asRepoApp.dockerBuildStage
        ? { dockerBuildStage: asRepoApp.dockerBuildStage }
        : {}),
    };
    notes.push(
      reportText("compose.becameApp", {
        repo: repoTarget.repo,
        branch: repoTarget.branch,
      }),
    );
  } else if (isCompose) {
    source = "compose";
    const inline = (detail.composeFile ?? "").trim();
    if (!inline) notes.push(reportText("compose.keptHere"));
    const adapted = adaptComposeForDeplo(yamlText, composePlatform(c, svc));
    const retargeted = retargetPlatformEnvFiles(
      adapted.compose,
      mounts.value.files.map((f) => f.filePath),
    );
    compose = retargeted.compose;
    notes.push(
      ...adapted.changes,
      ...retargeted.changes,
      ...(detail.registriesCarried ? [] : composeRegistryNotes(compose)),
    );
    const takenNames = await namesTakenOnNetwork({
      teamId: await requireActiveTeamId(),
      environmentId: home.environmentId,
      serverId: await landingServerId(home.serverId),
    });
    const mine = new Set(composeNamesOnNetwork(compose));
    // One network per Environment (ADR-0028), so two stacks that both call their database db collide.
    const renamed = renameClashingServices(
      compose,
      new Set([...takenNames].filter((n) => mine.has(n))),
      name,
      takenNames,
    );
    if (renamed.renames.size > 0) {
      compose = renamed.compose;
      notes.push(...renamed.changes.map((c) => c.english));
      for (const d of domains.value) {
        const to = d.service && renamed.renames.get(d.service.toLowerCase());
        if (to) d.service = to;
      }
      serviceRenames = renamed.renames;
      renameHostTokens(env, renamed.renames);
    }
    notes.push(...composeAdvice(compose));
    const builders = composeBuildServices(compose);
    if (builders.length > 0)
      notes.push(
        blocker(
          reportText("compose.builds", {
            names: builders.join(", "),
            count: builders.length,
          }),
        ),
      );
    const services = composeServiceCount(compose);
    if (services === null) notes.push(blocker(reportText("compose.invalid")));
    else if (services === 0)
      notes.push(blocker(reportText("compose.noServices")));
    if (/^\s*env_file\s*:/m.test(compose) && home.serverId) {
      const { serverSupports } =
        await import("../../infra/agent-client/preflight");
      const { COMPOSE_PROJECTDIR_CAPABILITY } =
        await import("../../infra/agent-client/hello-capabilities");
      if (!(await serverSupports(home.serverId, COMPOSE_PROJECTDIR_CAPABILITY)))
        notes.push(blocker(reportText("compose.oldAgent")));
    }
    const wantedPorts = composeHostPorts(compose);
    if (wantedPorts.length > 0 && home.serverId && (await canExposePorts())) {
      try {
        const { hostPortsInUse } = await import("../databases/server-ports");
        const probe = await hostPortsInUse(home.serverId, wantedPorts);
        if (probe.checked && probe.inUse.length > 0)
          notes.push(
            blocker(
              reportText("compose.portsTaken", {
                ports: probe.inUse.join(", "),
                count: probe.inUse.length,
              }),
            ),
          );
      } catch {}
    }
    if (detail.isolatedDeployment) notes.push(reportText("compose.isolated"));
  } else {
    const app = detail as SourceApplication;
    const mapped = mapSource(app);
    notes.push(...mapped.notes);
    if (mapped.value.kind === "git") {
      source = mapped.value.repo.provider === "github" ? "github" : "git";
      repo = mapped.value.repo;
      if (app.gitConnection)
        repo = {
          ...repo,
          connectionId: await landGitConnection(
            app.gitConnection,
            repo.repo,
            notes,
            { liveCopy: home.liveCopy },
          ),
        };
    } else if (mapped.value.kind === "docker-image") {
      source = "docker-image";
      dockerImage = mapped.value.image;
    } else {
      source = "upload";
      const watched = (app.watchPaths ?? []).filter((p) => p.trim());
      if (app.upload === undefined)
        notes.push(
          blocker(
            lines(
              reportText("source.toSet"),
              watched.length > 0 &&
                reportText("source.watchPaths", { paths: watched.join(", ") }),
            ),
          ),
        );
    }
    const mappedBuild = mapBuildSettings(app);
    if (!app.nativeBuild) notes.push(...mappedBuild.notes);
    Object.assign(build, mappedBuild.value, app.nativeBuild ?? {});
    const mappedPorts = mapPorts(app);
    ports = mappedPorts.value;
    notes.push(...mappedPorts.notes);
    notes.push(...unsupportedNotes(app));
  }

  return { serviceRenames, source, repo, dockerImage, compose, ports, build };
}
