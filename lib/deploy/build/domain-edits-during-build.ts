import "server-only";

import { loadDeployment } from "../../data/app-graph-load";
import {
  followAppAddress,
  followAppServer,
} from "../../data/dns-providers/follow";
import {
  primaryDomainName,
  syncProductionUrl,
} from "../../data/domains/primary-domain";
import type { RoutableDomain } from "../../data/domains/routes";
import { routableForDeploy } from "./deploy-routes";
import { log } from "./deployment-state";
import { rerouteApp } from "./reroute";
import { messageOf } from "../../utils";

const CONNECTOR_WAIT_MS = 30_000;

const routesKey = (routes: RoutableDomain[]) =>
  routes
    .map((r) => JSON.stringify(r))
    .sort()
    .join("\n");

// A domain edit during the build is deferred, and the stack went live with the routes read at its start.
export async function applyDomainEditsMadeDuringBuild(
  depId: string,
  appId: string,
  builtRoutes: RoutableDomain[],
): Promise<void> {
  try {
    if ((await loadDeployment(depId))?.status !== "ready") return;
    // It may run on another server than before: its Cloudflare domains reach it through that server's tunnel.
    const followed = await followAppServer(appId, CONNECTOR_WAIT_MS);
    if (followed.moved.length > 0)
      log(
        depId,
        "info",
        `Moved ${followed.moved.join(", ")} to the Cloudflare Tunnel on this server`,
      );
    if (followed.problems.length > 0)
      log(
        depId,
        "warn",
        `Could not move these to the Cloudflare Tunnel on this server, Deplo tries again shortly: ${followed.problems.join("; ")}`,
      );
    const repointed = await followAppAddress(appId);
    if (repointed.moved.length > 0)
      log(
        depId,
        "info",
        `Pointed the DNS of ${repointed.moved.join(", ")} at this server`,
      );
    if (repointed.problems.length > 0)
      log(
        depId,
        "warn",
        `Could not point the DNS of these at this server, change it in Cloudflare: ${repointed.problems.join("; ")}`,
      );
    const current = await routableForDeploy(
      appId,
      "production",
      await primaryDomainName(appId),
    );
    if (routesKey(current) !== routesKey(builtRoutes)) {
      const result = await rerouteApp(appId);
      if (result === "deferred") return;
      if (result === "rerouted")
        log(depId, "info", "Applied the domain changes made during the build");
    }
    await syncProductionUrl(appId);
  } catch (e) {
    log(
      depId,
      "warn",
      `The domain changes made during the build could not be applied: ${messageOf(
        e,
      )}. Deploy again to apply them.`,
    );
  }
}
