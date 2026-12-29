import type { EnvPair, SharedRef } from "../../map/env";
import type { SourceSharedEnv } from "../../model";
import type {
  DeploExport,
  DeploExportApp,
  DeploExportSharedVar,
  DeploExportVar,
} from "../export-shape";
import { type Placement, placementOf } from "./placement";

const pairs = (vars: Pick<DeploExportVar, "key" | "value">[]): EnvPair[] =>
  vars.map(({ key, value }) => ({ key, value }));

function sharedVarsOf(vars: DeploExportVar[]): SourceSharedEnv | null {
  if (vars.length === 0) return null;
  return {
    envEntries: pairs(vars),
    secretEnvKeys: vars.filter((v) => v.secret).map((v) => v.key),
  };
}

interface EnvShape {
  envEntries: EnvPair[];
  previewEnvEntries: EnvPair[];
  previewSecretEnvKeys?: string[];
  secretEnvKeys: string[];
  productionOnlyEnvKeys: string[];
  sharedRefs: SharedRef[];
}

// A linked shared variable becomes a reference at the narrowest level that offers it here, so the import links it again.
export function appEnv(x: DeploExport, a: DeploExportApp): EnvShape {
  const own = new Set(a.env.map((e) => e.key));
  const at = placementOf(x, a);
  const refs: SharedRef[] = [];
  const copies: DeploExportVar[] = [];
  for (const v of x.sharedVars) {
    if (own.has(v.key)) continue;
    if (!v.appIds.includes(a.id) && !v.autoInject) continue;
    const level = levelFor(v, at);
    if (level) refs.push({ key: v.key, level, sharedKey: v.key, whole: true });
    else copies.push(v);
  }
  const runtime = [
    ...a.env.filter((e) => e.targets.includes("production")),
    ...copies,
  ];
  // A preview override replaces the app's variable of that name in a preview.
  const overrides = a.previewEnv ?? [];
  const previewVars = [
    ...a.env.filter(
      (e) =>
        !e.targets.includes("production") &&
        !overrides.some((o) => o.key === e.key),
    ),
    ...overrides,
  ];
  const secret = new Set([
    ...a.env.filter((e) => e.secret).map((e) => e.key),
    ...copies.filter((e) => e.secret).map((e) => e.key),
    ...x.sharedVars
      .filter((v) => v.secret && refs.some((r) => r.key === v.key))
      .map((v) => v.key),
  ]);
  return {
    envEntries: [
      ...pairs(runtime),
      ...refs.map((r) => ({ key: r.key, value: `\${{${r.level}.${r.key}}}` })),
    ],
    previewEnvEntries: pairs(previewVars),
    previewSecretEnvKeys: a.previewEnv
      ? previewVars.filter((e) => e.secret).map((e) => e.key)
      : undefined,
    secretEnvKeys: [...secret],
    productionOnlyEnvKeys: a.env
      .filter((e) => e.targets.includes("production"))
      .filter((e) => !e.targets.includes("preview"))
      .map((e) => e.key),
    sharedRefs: refs,
  };
}

function levelFor(
  v: DeploExportSharedVar,
  at: Placement,
): SharedRef["level"] | null {
  if (v.environmentIds.includes(at.environmentId)) return "environment";
  if (v.projectIds.includes(at.projectId)) return "project";
  if (v.teamWide) return "team";
  return null;
}

export function teamShared(x: DeploExport) {
  return sharedVarsOf(x.sharedVars.filter((v) => v.teamWide));
}

export function projectShared(x: DeploExport, projectId: string) {
  return sharedVarsOf(
    x.sharedVars.filter((v) => !v.teamWide && v.projectIds.includes(projectId)),
  );
}

export function environmentShared(x: DeploExport, at: Placement) {
  return sharedVarsOf(
    x.sharedVars.filter(
      (v) =>
        !v.teamWide &&
        !v.projectIds.includes(at.projectId) &&
        v.environmentIds.includes(at.environmentId),
    ),
  );
}
