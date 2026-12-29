import { posix } from "node:path";
import { composeServiceNames } from "../../deploy/compose-lint/routing";
import { deploFilesPath } from "../map/source-platform";
import {
  composeVolumeHostNames,
  composeVolumeMounts,
  isDataHostPath,
} from "../map/volume-discovery";
import {
  type RuntimeQuery,
  type ServiceRuntime,
  type SourceCredential,
  StopAcceptedError,
} from "../source";
import {
  listStorages,
  resourceState,
  resourceStatus,
  startResource,
  stopResource,
} from "./client";
import { coolifyMounts } from "./map/mounts";
import { resolveGroup } from "./resource-index";

const STOP_BASE_MS = 90_000;
const STOP_PER_CONTAINER_MS = 20_000;
const STOP_DEADLINE_CAP_MS = 240_000;
const STOP_POLL_MS = 1_500;

export async function serviceRuntime(
  c: SourceCredential,
  svc: RuntimeQuery,
): Promise<ServiceRuntime> {
  const group = await resolveGroup(c, svc.kind, svc.id);
  const storages = await listStorages(c, group, svc.id);
  const { mounts } = coolifyMounts(storages, svc.id);
  const volumes = mounts
    .filter((m) => m.type === "volume" && m.volumeName)
    .map((m) => ({ name: m.volumeName!, mountPath: m.mountPath }));
  const hostMounts = mounts
    .filter(
      (m) =>
        m.hostPath &&
        (m.type === "bind" ||
          (m.type === "file" &&
            svc.kind === "compose" &&
            m.hostPath.startsWith("/") &&
            isDataHostPath(m.hostPath) &&
            deploFilesPath(m.hostPath) == null)),
    )
    .map((m) => ({ hostPath: m.hostPath!, mountPath: m.mountPath }));
  for (const m of svc.declaredBindMounts)
    if (
      m.stackRelative &&
      !hostMounts.some(
        (h) =>
          h.mountPath === m.mountPath &&
          posix.basename(h.hostPath) === posix.basename(m.hostPath),
      )
    )
      hostMounts.push(m);

  const status = await resourceStatus(c, group, svc.id);
  const running = status.startsWith("running");
  const notes: string[] = [];
  // Coolify renames every volume a stack declares to <uuid>_<key>, honouring neither external: true nor a pinned name:.
  const pinnedPaths = new Map(
    composeVolumeMounts(svc.composeFile ?? "").map((m) => [
      m.name,
      m.mountPath,
    ]),
  );
  for (const [alias, name] of composeVolumeHostNames(svc.composeFile ?? "")) {
    const mountPath = pinnedPaths.get(alias);
    if (!mountPath || volumes.some((v) => v.name === name)) continue;
    notes.push(
      `The compose file mounts "${name}" at ${mountPath}, but {panel} ignored that and gave ${svc.appName} a volume of its own there - so whatever is in "${name}" was never this stack's data, and Deplo does not copy it.`,
    );
  }
  if (volumes.length + hostMounts.length === 0)
    notes.push(
      `{panel} says ${svc.appName} mounts nothing, so there is nothing to copy.`,
    );
  else if (!running)
    notes.push(
      `${svc.appName} is already stopped on {panel}, which is exactly the state its data has to be read in.`,
    );

  return {
    volumes,
    hostMounts,
    running,
    runningUnknown: !running && !status.startsWith("exited"),
    notes,
  };
}

export async function stopService(
  c: SourceCredential,
  kind: string,
  id: string,
): Promise<void> {
  const group = await resolveGroup(c, kind, id);
  await stopResource(c, group, id);

  const started = Date.now();
  let allowed = 0;
  for (;;) {
    const state = await resourceState(c, group, id);
    // Degraded, restarting or no answer: something of it may still be writing.
    if (state.status.startsWith("exited")) return;
    if (!allowed)
      allowed = stopDeadlineMs(composeServiceNames(state.compose).length);
    if (Date.now() - started >= allowed)
      throw new StopAcceptedError(
        `Coolify accepted the stop for that service but had not reported it stopped ${Math.round(allowed / 1000)} seconds later.`,
      );
    await new Promise((r) => setTimeout(r, STOP_POLL_MS));
  }
}

// No polling on the way back: Coolify's status reads exited for minutes after the container is up again.
export async function startService(
  c: SourceCredential,
  kind: string,
  id: string,
): Promise<void> {
  await startResource(c, await resolveGroup(c, kind, id), id);
}

export function stopDeadlineMs(containers: number): number {
  return Math.min(
    STOP_DEADLINE_CAP_MS,
    STOP_BASE_MS + Math.max(1, containers) * STOP_PER_CONTAINER_MS,
  );
}
