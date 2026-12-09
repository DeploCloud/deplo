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
      `${masked.join(", ")} came across as secrets, as {panel} marked them: write-only here too, and never shown again.`,
    );
  const aliased = refs.filter(
    (r) =>
      r.whole &&
      r.key !== r.sharedKey &&
      sharedEntry(home.shared, r.level, r.sharedKey) != null,
  );
  if (linkable.length > 0)
    notes.push(
      `${linkable.map((r) => r.key).join(", ")} read a shared variable on {panel}, so ${
        linkable.length === 1 ? "it is" : "they are"
      } linked to the shared variable of the same name here instead of carrying a copy. Unlink under Variables to give this app its own value.`,
    );
  if (aliased.length > 0)
    notes.push(
      `${aliased
        .map((r) => `${r.key} read {{${r.level}.${r.sharedKey}}}`)
        .join(
          ", ",
        )}. A link here injects under the shared variable's own name, so it cannot be called something else - the value {panel} resolved came across instead.`,
    );
  if (refResolved.unresolved.length > 0)
    notes.push(
      blocker(
        `${refResolved.unresolved.join(
          ", ",
        )} still read a shared variable {panel} did not answer with the value behind. Put the real values in under Variables.`,
      ),
    );
  const renamed = renameDatabaseHosts(env, home.dbHosts);
  if (renamed.length > 0)
    notes.push(
      `${renamed.join(", ")} named the database by its {panel} hostname, which does not exist here, so ${
        renamed.length === 1 ? "it now names" : "they now name"
      } the one Deplo gave it.`,
    );

  if (argEntries.length > 0)
    notes.push(
      `${argEntries.length} build argument(s) became environment variables - that is how Deplo passes values to a build.`,
    );
  const interpolated = envNeedsInterpolation(env);
  if (interpolated.length > 0)
    notes.push(
      blocker(
        `Deplo does not resolve {panel}'s \`\${{...}}\` templating - put the real values in: ${interpolated.join(", ")}.`,
      ),
    );

  return { env, linkable, dropped, secretKeys };
}
