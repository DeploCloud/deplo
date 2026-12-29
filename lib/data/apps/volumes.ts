import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  apps as appsTable,
  appVolumes as appVolumesTable,
} from "../../db/schema/control-plane/apps";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireMountHostVolumes } from "../../membership";
import { composeServiceNames } from "../../deploy/compose-stack/compose-read";
import {
  deriveVolumeName,
  kindOf,
  reservedMountPath,
  VOLUME_NAME_MAX,
  VOLUME_NAME_RE,
} from "../../apps/volume-model";
import { MOUNT_PROPAGATIONS } from "../../types/container";
import { loadAppGraph } from "../app-graph-load";
import { volumesToRows } from "../app-graph-rows/app";
import { requireAppCapability } from "../node-access";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { hostNameClaims, volumeNameClash } from "../host-name-claims";
import { usesComposeStack } from "../../utils";
import type { VolumeMount } from "../../types/container";
import { userError } from "../../i18n/user-error";

export { deriveVolumeName };

export function validateVolumes(
  raw: VolumeMount[],
  existingMounts: { filePath: string }[] | null | undefined,
  composeServices?: string[] | null,
  opts?: {
    imported?: boolean;
  },
): VolumeMount[] | null {
  const seenPath = new Set<string>();
  const seenName = new Set<string>();
  const mountFilePaths = (existingMounts ?? []).map((m) => m.filePath);
  const out: VolumeMount[] = [];
  for (const v of raw) {
    let service: string | null = null;
    if (composeServices) {
      const wanted = (v.service ?? "").trim();
      if (wanted && !composeServices.includes(wanted)) {
        throw userError("apps.compose.serviceMissing", { service: wanted });
      }
      service = wanted || null;
    }
    const mountPath = (v.mountPath ?? "").trim().replace(/\/+$/, "") || "/";

    // "$" too: a path holding one interpolates from the env-file at up, so it never means what it says.
    if (!/^\/[^\s:$]*$/.test(mountPath) || mountPath.length < 2) {
      throw userError("apps.volumes.mountPathInvalid", {
        path: String(v.mountPath),
      });
    }
    if (mountPath.split("/").includes("..")) {
      throw userError("apps.volumes.mountPathDotDot", {
        path: String(v.mountPath),
      });
    }

    if (reservedMountPath(mountPath, opts?.imported ? "app" : kindOf(v))) {
      throw userError("apps.volumes.mountPathReserved", { path: mountPath });
    }
    if (
      mountFilePaths.some((raw) => {
        const f = raw.replace(/\/+$/, "");
        return (
          f === mountPath ||
          mountPath.startsWith(f + "/") ||
          f.startsWith(mountPath + "/")
        );
      })
    ) {
      throw userError("apps.volumes.mountPathConfigFile", { path: mountPath });
    }
    const pathKey = `${service ?? ""}\u0000${mountPath}`;
    if (seenPath.has(pathKey)) {
      throw userError("apps.volumes.mountPathDuplicate", { path: mountPath });
    }
    seenPath.add(pathKey);

    const name = (
      (v.name ?? "").trim() || deriveVolumeName(mountPath)
    ).toLowerCase();

    if (v.type === "app") {
      const projectPath = (v.projectPath ?? "")
        .trim()
        .replace(/^\.\/+/, "")
        .replace(/\/+$/, "");
      if (projectPath === "" || projectPath.startsWith("/")) {
        throw userError("apps.volumes.filesPathRelative", {
          path: String(v.projectPath),
        });
      }
      if (/[\s:$]/.test(projectPath)) {
        throw userError("apps.volumes.filesPathChars", {
          path: String(v.projectPath),
        });
      }
      if (projectPath.split("/").includes("..")) {
        throw userError("apps.volumes.filesPathDotDot", {
          path: String(v.projectPath),
        });
      }
      out.push({
        id: v.id || newId("vol"),
        type: "app",
        name,
        projectPath,
        ...(service ? { service } : {}),
        mountPath,
        readOnly: Boolean(v.readOnly),
      });
      continue;
    }

    if (v.type === "host") {
      const hostPath = (v.hostPath ?? "").trim().replace(/\/+$/, "");
      if (!/^\/[^\s:$]*$/.test(hostPath) || hostPath.length < 2) {
        throw userError("apps.volumes.hostPathInvalid", {
          path: String(v.hostPath),
        });
      }
      if (hostPath.split("/").includes("..")) {
        throw userError("apps.volumes.hostPathDotDot", {
          path: String(v.hostPath),
        });
      }

      const propagation = v.propagation;
      if (propagation && !MOUNT_PROPAGATIONS.includes(propagation)) {
        throw userError("apps.volumes.propagationUnknown", {
          value: propagation,
          options: (locale) =>
            new Intl.ListFormat(locale, { type: "disjunction" }).format(
              MOUNT_PROPAGATIONS,
            ),
        });
      }
      out.push({
        id: v.id || newId("vol"),
        type: "host",
        name,
        hostPath,
        ...(service ? { service } : {}),
        mountPath,
        readOnly: Boolean(v.readOnly),
        ...(propagation ? { propagation } : {}),
      });
      continue;
    }

    if (!VOLUME_NAME_RE.test(name) || name.length > VOLUME_NAME_MAX) {
      throw userError("apps.volumes.nameInvalid", {
        name,
        max: VOLUME_NAME_MAX,
      });
    }
    if (seenName.has(name)) {
      throw userError("apps.volumes.nameDuplicate", { name });
    }
    seenName.add(name);

    out.push({
      id: v.id || newId("vol"),
      name,
      ...(service ? { service } : {}),
      mountPath,
      readOnly: Boolean(v.readOnly),
    });
  }
  return out.length ? out : null;
}

// Only names this save adds are checked, so an app already holding one keeps saving.
async function assertVolumeNamesFree(
  app: { id: string; slug: string; volumes?: VolumeMount[] | null },
  next: VolumeMount[],
  tx: DbTx,
): Promise<void> {
  const named = (vs: VolumeMount[]) =>
    vs.filter((v) => kindOf(v) === "named").map((v) => v.name ?? "");
  const had = new Set(named(app.volumes ?? []));
  const added = named(next).filter((n) => n && !had.has(n));
  if (added.length === 0) return;
  const claims = await hostNameClaims(tx);
  const taken = added.find((n) => volumeNameClash(app, n, claims));
  if (taken) throw userError("apps.volumes.nameClash", { name: taken });
}

// A Volume Deplo made for an unnamed place stays marked as such while its place is the same.
export function keepOrigins(
  next: VolumeMount[] | null,
  had: readonly VolumeMount[] | null | undefined,
): VolumeMount[] | null {
  if (!next) return next;
  return next.map((v) => {
    const was = (had ?? []).find((h) => h.id === v.id);
    return was?.origin &&
      kindOf(v) === "named" &&
      was.mountPath === v.mountPath &&
      (was.service ?? "") === (v.service ?? "")
      ? { ...v, origin: was.origin }
      : v;
  });
}

export async function setAppVolumes(
  id: string,
  volumes: VolumeMount[],
  opts?: {
    imported?: boolean;
  },
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");

  // A host bind mount escapes the per-app sandbox, so it takes the dedicated grant on top of configure_apps.
  if (volumes.some((v) => v.type === "host")) {
    await requireMountHostVolumes();
  }
  const actor = await actorName();
  await getDb().transaction(async (tx) => {
    const p = await loadAppGraph(id, tx);
    if (!p || p.teamId !== membership.teamId) throw userError("apps.notFound");
    const composeServices = usesComposeStack(p)
      ? composeServiceNames(p.compose)
      : null;
    const validated = keepOrigins(
      validateVolumes(volumes, p.mounts, composeServices, opts),
      p.volumes,
    );
    await assertVolumeNamesFree(p, validated ?? [], tx);
    await tx.delete(appVolumesTable).where(eq(appVolumesTable.appId, id));
    const rows = volumesToRows(id, validated);
    if (rows.length > 0) await tx.insert(appVolumesTable).values(rows);
    await tx
      .update(appsTable)
      .set({ pendingChangesAt: nowIso(), updatedAt: nowIso() })
      .where(eq(appsTable.id, id));
  });
  await recordActivity("app", activityText("apps.volumes"), actor, id);
}
