import "server-only";

import { status as GrpcStatus, type ServiceError } from "@grpc/grpc-js";
import type { AgentRelease } from "../../agent/release";
import { isNewer } from "../../version";
import { connectAgent, openAgent } from "./connect";
import {
  AgentUninstallUnsupportedError,
  AgentUpdateUnsupportedError,
} from "./errors";
import {
  SELF_UNINSTALL_CAPABILITY,
  SELF_UPDATE_CAPABILITY,
} from "./hello-capabilities";
import { userError } from "../../i18n/user-error";

export async function selfUpdateServerAgent(
  serverId: string,
  release: AgentRelease,
  downloadBase?: string | null,
): Promise<{ version: string; restarting: boolean }> {
  const { servedByDeplo } = await import("../../agent/release");
  const fromGitHub: Record<string, { url: string; sha256: string }> = {};
  for (const [arch, bin] of Object.entries(release.binaries)) {
    if (bin) fromGitHub[arch] = { url: bin.url, sha256: bin.sha256 };
  }
  const binaries = servedByDeplo(fromGitHub, "deplo-agent", downloadBase);

  const conn = await openAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(SELF_UPDATE_CAPABILITY)) {
      throw new AgentUpdateUnsupportedError("servers.agent.old.selfUpdate", {
        version: release.version,
      });
    }
    // Forward-only: an agent ahead of the pin stays where it is.
    if (isNewer(hello.agentVersion, release.version))
      throw userError("servers.agent.newerThanRelease", {
        version: hello.agentVersion,
        release: release.version,
      });
    return await conn.selfUpdate(release.version, binaries);
  } catch (e) {
    if (
      !(e instanceof AgentUpdateUnsupportedError) &&
      (e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED
    ) {
      throw new AgentUpdateUnsupportedError("servers.agent.old.selfUpdate", {
        version: release.version,
      });
    }
    throw e;
  } finally {
    conn.close();
  }
}

export async function selfUninstallServerAgent(
  serverId: string,
  deadlineMs?: number,
): Promise<string[]> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(SELF_UNINSTALL_CAPABILITY)) {
      throw new AgentUninstallUnsupportedError("servers.agent.old.uninstall");
    }
    return await conn.selfUninstall(deadlineMs);
  } catch (e) {
    if (
      !(e instanceof AgentUninstallUnsupportedError) &&
      (e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED
    ) {
      throw new AgentUninstallUnsupportedError("servers.agent.old.uninstall");
    }
    throw e;
  } finally {
    conn.close();
  }
}
