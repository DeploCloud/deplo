import "server-only";

import { blocker, type Note } from "../../migration/note";
import type { SourceApplication, SourceCompose } from "../../migration/model";
import {
  envEntriesOf,
  envNeedsInterpolation,
  parseEnvBlob,
  renameDatabaseHosts,
  resolveSharedRefs,
  type SharedRefLevel,
} from "../../migration/map/env";
import { type SharedIndex, sharedEntry } from "./shared-vars-import";
import { reportText } from "../../migration/report-text";

export function mapAppEnv(
  detail: SourceApplication & SourceCompose,
  home: { shared: SharedIndex; dbHosts: Map<string, string> },
  notes: Note[],
) {
  const envEntries = envEntriesOf(detail);
  const argEntries = parseEnvBlob(
    (detail as SourceApplication).buildArgs,
  ).filter((a) => !envEntries.some((e) => e.key === a.key));
  const rows = [...envEntries, ...argEntries];

  const refs = (detail.sharedRefs ?? []).filter(
    (r) => !argEntries.some((a) => a.key === r.key),
  );
  const linkable = refs.filter(
    (r) =>
      r.whole &&
      r.key === r.sharedKey &&
      sharedEntry(home.shared, r.level, r.sharedKey)?.varId != null,
  );
  // Typed secret only where the panel said so: a secret is immutable here and a fork's preview drops it.
  const secretKeys = new Set(detail.secretEnvKeys ?? []);
  // The app's own copy if the link is refused, typed like any other of its variables.
  const dropped = new Map<
    string,
    { key: string; value: string; secret: boolean }
  >();
  for (const r of linkable) {
    const i = rows.findIndex((e) => e.key === r.key);
    if (i !== -1)
      dropped.set(r.key, {
        ...rows.splice(i, 1)[0],
        secret: secretKeys.has(r.key),
      });
  }
  const lookup = (level: SharedRefLevel, key: string) =>
    sharedEntry(home.shared, level, key)?.value;
  const refResolved = resolveSharedRefs(rows, lookup);
  resolveSharedRefs([...dropped.values()], lookup);
  const productionOnly = new Set(detail.productionOnlyEnvKeys ?? []);
  const env = rows.map((e) => ({
    ...e,
    type: secretKeys.has(e.key) ? ("secret" as const) : ("plain" as const),
    ...(productionOnly.has(e.key) && { targets: ["production" as const] }),
  }));
  const masked = env.filter((e) => e.type === "secret").map((e) => e.key);
  if (masked.length > 0)
    notes.push(
      reportText("env.secrets", {
        names: masked.join(", "),
        count: masked.length,
      }),
    );
  const aliased = refs.filter(
    (r) =>
      r.whole &&
      r.key !== r.sharedKey &&
      sharedEntry(home.shared, r.level, r.sharedKey) != null,
  );
  if (linkable.length > 0)
    notes.push(
      reportText("env.linked", {
        names: linkable.map((r) => r.key).join(", "),
        count: linkable.length,
      }),
    );
  if (aliased.length > 0)
    notes.push(
      reportText("env.otherName", {
        names: aliased
          .map((r) => `${r.key} (${r.level}.${r.sharedKey})`)
          .join(", "),
        count: aliased.length,
      }),
    );
  if (refResolved.unresolved.length > 0)
    notes.push(
      blocker(
        reportText("env.unresolved", {
          names: refResolved.unresolved.join(", "),
          count: refResolved.unresolved.length,
        }),
      ),
    );
  const renamed = renameDatabaseHosts(env, home.dbHosts);
  if (renamed.length > 0)
    notes.push(
      reportText("env.databaseHost", {
        names: renamed.join(", "),
        count: renamed.length,
      }),
    );

  if (argEntries.length > 0)
    notes.push(reportText("env.buildArguments", { count: argEntries.length }));
  const interpolated = envNeedsInterpolation(env);
  if (interpolated.length > 0)
    notes.push(
      blocker(
        reportText("env.template", {
          names: interpolated.join(", "),
          count: interpolated.length,
        }),
      ),
    );

  return { env, linkable, dropped, secretKeys };
}
