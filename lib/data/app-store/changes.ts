import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { decryptSecretOrThrow } from "../../crypto";
import type { DbTx } from "../../db/client";
import {
  appStoreInstalls,
  appStoreUpdateChanges,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import { appMounts, apps } from "../../db/schema/control-plane/apps";
import { envVars } from "../../db/schema/control-plane/env-vars";
import { composeNamesOnNetwork } from "../../deploy/compose-stack/compose-read";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import {
  applyServiceRenames,
  renameClashingServices,
} from "../../migration/map/compose-rename";
import { renameHostTokens } from "../../migration/map/env";
import { getTemplateBlueprint, parseToml } from "../../templates/blueprint";
import type { StoreRelease } from "../../templates/releases";
import type { App } from "../../types/app";
import { insertEnvVars, loadEnvVarsForApp } from "../app-graph-load";
import { newEnvVars } from "../apps/new-app";
import { primaryDomainName } from "../domains/primary-domain";
import { namesTakenOnNetwork } from "../name-clash";
import { serviceRenames } from "./service-names";

/** What installing a release changes in an App, worked out before anything is touched. */
export interface StoreChanges {
  compose: string;
  /** The names this App gave the release's services, lowercase to its own. */
  renames: Map<string, string>;
  env: { key: string; value: string }[];
  files: { path: string; before: string | null; content: string }[];
}

const TOKEN = /\$\{([a-zA-Z0-9_]+)(?::[0-9_]+)?\}/g;
const tokensOf = (value: string) =>
  [...value.matchAll(TOKEN)].map((m) => m[1]!);

export async function changesFor(
  app: App,
  installed: StoreRelease,
  target: StoreRelease,
): Promise<StoreChanges> {
  const mine = app.compose ?? "";
  const renames = serviceRenames(installed.compose, mine);
  if (!renames) throw userError("apps.store.noMatch");
  let compose = applyServiceRenames(target.compose, renames);

  // A service the release adds makes way for one of that name already on the App's network.
  const had = new Set(composeNamesOnNetwork(mine).map((n) => n.toLowerCase()));
  const taken = await namesTakenOnNetwork(
    { ...app, environmentId: app.environmentId ?? null },
    app.id,
  );
  const clashing = composeNamesOnNetwork(compose)
    .map((n) => n.toLowerCase())
    .filter((n) => !had.has(n) && taken.has(n));
  const added = renameClashingServices(compose, new Set(clashing), null, taken);
  compose = added.compose;
  for (const [from, to] of added.renames) renames.set(from, to);

  const { env, files } = await configChanges(app, installed, target, renames);
  return { compose, renames, env, files };
}

async function configChanges(
  app: App,
  installed: StoreRelease,
  target: StoreRelease,
  renames: Map<string, string>,
): Promise<Pick<StoreChanges, "env" | "files">> {
  const from = parseToml(installed.config);
  const to = parseToml(target.config);
  const has = new Map(
    (await loadEnvVarsForApp(app.id)).map((v) => [v.key, v.valueEnc]),
  );
  const envOf = (c: typeof from) =>
    c.configEnv.length ? c.configEnv : c.variables;
  const known = new Map<string, string>();
  const own = new Set(from.variables.map((v) => v.key));
  for (const { key, value } of envOf(from)) {
    const name = /^\$\{([a-zA-Z0-9_]+)\}$/.exec(value)?.[1];
    const enc = has.get(key);
    if (name && own.has(name) && enc)
      known.set(name, decryptSecretOrThrow(enc, `The variable ${key}`));
  }

  const old = new Set(envOf(from).map((e) => e.key));
  const fresh = envOf(to).filter((e) => !old.has(e.key) && !has.has(e.key));
  // A password made at install cannot be made again: a new variable built on it would hold another one.
  const generated = new Map(
    from.variables
      .filter((v) => !known.has(v.key) && tokensOf(v.value).length > 0)
      .map((v) => [v.key, v.value]),
  );
  for (const e of fresh)
    if (tokensOf(e.value).some((t) => generated.has(t)))
      throw userError("apps.store.variableUnknown", { name: e.key });

  const domain = (await primaryDomainName(app.id)) ?? "";
  const names = new Set(fresh.map((e) => e.key));
  const env = getTemplateBlueprint(
    { slug: target.template, ...target },
    { domain, known },
  ).env.filter((e) => names.has(e.key));
  renameHostTokens(env, renames);

  const renamed = (content: string) => {
    const e = { key: "", value: content };
    renameHostTokens([e], renames);
    return e.value;
  };
  const files: StoreChanges["files"] = [];
  const before = new Map(from.mounts.map((m) => [m.filePath, m.content]));
  const now = new Map((app.mounts ?? []).map((m) => [m.filePath, m.content]));
  for (const { filePath: path, content } of to.mounts) {
    // The release tool refuses a changed file that holds a value of the App's own.
    if (!path || before.get(path) === content || tokensOf(content).length > 0)
      continue;
    const current = now.get(path);
    const shipped = before.get(path);
    if (current === undefined) {
      if (shipped === undefined)
        files.push({ path, before: null, content: renamed(content) });
    } else if (shipped !== undefined && current === renamed(shipped))
      files.push({ path, before: current, content: renamed(content) });
  }
  return { env, files };
}

/** Writes the release's changes on the App, and beside them how to take them back: `updateId` null keeps no way back. */
export async function applyChanges(
  tx: DbTx,
  updateId: string | null,
  app: App,
  changes: StoreChanges,
  userId: string | null,
): Promise<void> {
  const undo = updateId
    ? [
        ...changes.env.map(({ key }) => ({
          updateId,
          kind: "variable",
          name: key,
          contentBefore: null,
        })),
        ...changes.files.map(({ path, before }) => ({
          updateId,
          kind: "file",
          name: path,
          contentBefore: before,
        })),
      ]
    : [];
  if (undo.length > 0) await tx.insert(appStoreUpdateChanges).values(undo);
  await insertEnvVars(tx, newEnvVars(changes.env, app.id, userId));
  let position = Math.max(
    0,
    ...(
      await tx
        .select({ position: appMounts.position })
        .from(appMounts)
        .where(eq(appMounts.appId, app.id))
    ).map((m) => m.position + 1),
  );
  for (const { path, before, content } of changes.files)
    if (before === null)
      await tx.insert(appMounts).values({
        appId: app.id,
        position: position++,
        filePath: path,
        content,
      });
    else {
      const same = await tx
        .update(appMounts)
        .set({ content })
        .where(
          and(
            eq(appMounts.appId, app.id),
            eq(appMounts.filePath, path),
            eq(appMounts.content, before),
          ),
        )
        .returning({ path: appMounts.filePath });
      // Its owner changed it since it was read: theirs is never overwritten.
      if (same.length === 0)
        throw userError("apps.store.busy", { name: app.name });
    }
  await tx
    .update(apps)
    .set({ compose: changes.compose, updatedAt: nowIso() })
    .where(eq(apps.id, app.id));
}

/** The release the App must not be given by itself again after this update. */
export const heldFrom = (u: { toRelease: number }) =>
  sql`greatest(${appStoreInstalls.heldRelease}, ${u.toRelease})`;

/** Puts back the release of before an update and what `applyChanges` wrote; a second call finds nothing left to take back. */
export async function takeChangesBack(
  tx: DbTx,
  update: typeof appStoreUpdates.$inferSelect,
): Promise<void> {
  const rows = await tx
    .delete(appStoreUpdateChanges)
    .where(
      and(
        eq(appStoreUpdateChanges.updateId, update.id),
        inArray(appStoreUpdateChanges.kind, ["variable", "file"]),
      ),
    )
    .returning();
  for (const { kind, name, contentBefore } of rows)
    if (kind === "variable")
      await tx
        .delete(envVars)
        .where(and(eq(envVars.appId, update.appId), eq(envVars.key, name)));
    else {
      const at = and(
        eq(appMounts.appId, update.appId),
        eq(appMounts.filePath, name),
      );
      if (contentBefore === null) await tx.delete(appMounts).where(at);
      else await tx.update(appMounts).set({ content: contentBefore }).where(at);
    }
  await tx
    .update(apps)
    .set({ compose: update.composeBefore, updatedAt: nowIso() })
    .where(eq(apps.id, update.appId));
  await tx
    .update(appStoreInstalls)
    .set({
      release: update.fromRelease,
      version: update.fromVersion,
      heldRelease: heldFrom(update),
      updatedAt: nowIso(),
    })
    .where(eq(appStoreInstalls.appId, update.appId));
}
