import "server-only";

import { blocker, type Note } from "../../migration/note";
import { randomToken } from "../../crypto";
import type { SourceCredential } from "../../migration/source";
import type {
  NativePreview,
  SourceApplication,
  SourceCompose,
} from "../../migration/model";
import {
  mapResources,
  swarmHealthCheck,
} from "../../migration/map/app-settings";
import { parseEnvBlob } from "../../migration/map/env";
import type { createApp } from "../apps/create";
import { updateAppResources } from "../apps/resources";
import { updateAppHealthCheck } from "../apps/settings";
import { addBasicAuthUser } from "../basic-auth";
import { landNativeOps } from "./app-ops";
import { type AddressRules, rehostPairs } from "./app-address-vars";
import { importCrons } from "./cron-import";
import type { SourceService } from "./source-tree";
import { lines, reason, reportText } from "../../migration/report-text";

export const LOCK_USERNAME = "migration-lock";

// Fails closed: an app that was password-protected over there never lands open here.
export async function importBasicAuth(
  appId: string,
  security: { username: string; password: string }[],
  notes: Note[],
): Promise<void> {
  if (security.length === 0) return;
  const refused: string[] = [];
  for (const s of security) {
    try {
      await addBasicAuthUser(appId, s.username, s.password, { imported: true });
    } catch (e) {
      refused.push(
        reportText("basicAuth.userRefused", {
          user: s.username,
          error: reason(e),
        }),
      );
    }
  }
  const landed = security.length - refused.length;
  if (refused.length === 0) {
    notes.push(reportText("basicAuth.kept", { count: landed }));
    return;
  }
  if (landed > 0) {
    notes.push(
      lines(
        ...refused,
        reportText("basicAuth.stillProtected", { count: landed }),
      ),
    );
    return;
  }
  try {
    await addBasicAuthUser(appId, LOCK_USERNAME, randomToken(24), {
      imported: true,
    });
  } catch (e) {
    throw new Error(
      lines(
        ...refused,
        reportText("basicAuth.unprotected", { error: reason(e) }),
      ),
    );
  }
  notes.push(
    blocker(
      lines(
        ...refused,
        reportText("basicAuth.locked", { user: LOCK_USERNAME }),
      ),
    ),
  );
}

// The base domain goes on its own, so a refused one does not take the other settings with it.
async function landNativePreview(
  appId: string,
  preview: NativePreview,
  servers: Map<string, string | undefined>,
  notes: Note[],
): Promise<void> {
  const { writeAppPreviewSettings } = await import("../previews/settings");
  // A new app starts with previews off; saying so again would only log a "Disabled" Activity line.
  const { baseDomain, serverId, enabled, ...rest } = preview;
  const server = serverId ? servers.get(serverId) : undefined;
  if (serverId && !server) notes.push(reportText("previews.server"));
  try {
    await writeAppPreviewSettings(appId, {
      ...rest,
      ...(enabled ? { enabled } : {}),
      ...(server ? { serverId: server } : {}),
    });
  } catch (e) {
    notes.push(reportText("previews.settingsRefused", { error: reason(e) }));
  }
  if (!baseDomain) return;
  try {
    await writeAppPreviewSettings(appId, { baseDomain });
  } catch (e) {
    notes.push(
      reportText("previews.domainRefused", {
        host: baseDomain,
        error: reason(e),
      }),
    );
  }
}

export async function landAppExtras(
  c: SourceCredential,
  svc: SourceService,
  detail: SourceApplication & SourceCompose,
  created: Awaited<ReturnType<typeof createApp>>,
  shape: {
    isCompose: boolean;
    secretKeys: Set<string>;
    serviceRenames: Map<string, string>;
    servers?: Map<string, string | undefined>;
    liveCopy?: boolean;
    address?: AddressRules;
  },
  notes: Note[],
): Promise<number> {
  const { isCompose, secretKeys, serviceRenames } = shape;
  const native = (detail as SourceApplication).nativeResources;
  const resources = native
    ? { value: native, notes: [] }
    : mapResources(detail);
  notes.push(...resources.notes);
  if (resources.value) {
    try {
      await updateAppResources(created.id, resources.value);
    } catch (e) {
      notes.push(reportText("settings.limits", { error: reason(e) }));
    }
  }

  // One panel fills healthCheck, the other keeps the same thing in Swarm's own shape.
  const health =
    (detail as SourceApplication).healthCheck ??
    swarmHealthCheck((detail as SourceApplication).healthCheckSwarm);
  if (health && !isCompose) {
    try {
      await updateAppHealthCheck(created.id, health);
    } catch (e) {
      notes.push(reportText("settings.healthCheck", { error: reason(e) }));
    }
  }

  await importBasicAuth(
    created.id,
    (detail as SourceApplication).security ?? [],
    notes,
  );

  const app = detail as SourceApplication;
  if (app.nativePreview)
    await landNativePreview(
      created.id,
      app.nativePreview,
      shape.servers ?? new Map(),
      notes,
    );
  if (!isCompose || app.nativePreview) {
    if (!app.nativePreview && app.isPreviewDeploymentsActive) {
      try {
        const { writeAppPreviewSettings } =
          await import("../previews/settings");
        const base = app.previewWildcard?.trim().replace(/^\*\./, "") || null;
        await writeAppPreviewSettings(created.id, {
          enabled: true,
          port: app.previewPort ?? null,
          maxActive:
            typeof app.previewLimit === "number" && app.previewLimit > 0
              ? Math.min(app.previewLimit, 50)
              : null,
          ...(base ? { baseDomain: base } : {}),
        });
      } catch (e) {
        notes.push(reportText("previews.notOn", { error: reason(e) }));
      }
    }
    let previewVars = (
      app.previewEnvEntries ?? parseEnvBlob(app.previewEnv)
    ).filter((v) => v.key);
    if (shape.address) {
      const moved = rehostPairs(previewVars, shape.address, {
        place: "preview",
      });
      previewVars = moved.pairs;
      notes.push(...moved.notes);
    }
    const previewSecrets = app.previewSecretEnvKeys
      ? new Set(app.previewSecretEnvKeys)
      : secretKeys;
    if (previewVars.length > 0) {
      const { setPreviewEnvVar } = await import("../previews/env-vars");
      const landed: string[] = [];
      const refused: string[] = [];
      for (const v of previewVars) {
        try {
          await setPreviewEnvVar(
            created.id,
            v.key,
            v.value,
            previewSecrets.has(v.key) ? "secret" : "plain",
          );
          landed.push(v.key);
        } catch (e) {
          refused.push(
            reportText("previews.variableRefused", {
              name: v.key,
              error: reason(e),
            }),
          );
        }
      }
      if (landed.length > 0)
        notes.push(
          reportText("previews.variables", { names: landed.join(", ") }),
        );
      if (refused.length > 0) notes.push(lines(...refused));
    }
  }

  if (detail.nativeOps)
    await landNativeOps(created.id, detail.nativeOps, isCompose, notes);

  return importCrons(
    c,
    isCompose ? "compose" : "application",
    svc.id,
    { kind: "app", id: created.id },
    notes,
    {
      serviceRenames,
      cronEnabled: detail.cronEnabled,
      paused: shape.liveCopy,
      address: shape.address,
    },
  );
}
