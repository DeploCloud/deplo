import type { HostMount, NamedVolume } from "../model";

import type { Mapped } from "./source-platform";
import { isAnonymousVolume, isDataHostPath } from "./volume-discovery";

export interface VolumePair {
  sourceVolume: string;
  targetVolume: string;
  mountPath: string;
  note: string | null;
}

export interface PairedHostMount {
  sourcePath: string;
  targetPath: string;
  mountPath: string;
  stackRelative: boolean;
}

function sharedTail(a: string, b: string): number {
  if (a === b) return Infinity;
  const x = a.split("/").reverse();
  const y = b.split("/").reverse();
  let n = 0;
  while (n < x.length && x[n] && x[n] === y[n]) n++;
  return n;
}

// Services of one stack may mount different directories at one path: the directory's own name tells them apart.
export function pairHostMounts(
  source: HostMount[],
  target: HostMount[],
): PairedHostMount[] {
  const from = source.filter((s) => isDataHostPath(s.hostPath));
  const alone = (mounts: HostMount[], path: string) =>
    mounts.filter((m) => m.mountPath === path).length === 1;
  const fits = from
    .flatMap((s) =>
      target
        .filter((t) => t.mountPath === s.mountPath)
        .map((t) => ({ s, t, score: sharedTail(s.hostPath, t.hostPath) })),
    )
    .filter(
      ({ s, score }) =>
        score > 0 || (alone(from, s.mountPath) && alone(target, s.mountPath)),
    )
    .sort((a, b) => (a.score === b.score ? 0 : b.score > a.score ? 1 : -1));
  const hits = new Map<HostMount, HostMount>();
  const taken = new Set<HostMount>();
  for (const { s, t } of fits) {
    if (hits.has(s) || taken.has(t)) continue;
    hits.set(s, t);
    taken.add(t);
  }
  return from.flatMap((s) => {
    const hit = hits.get(s);
    return hit
      ? [
          {
            sourcePath: s.hostPath,
            targetPath: hit.hostPath,
            mountPath: s.mountPath,
            stackRelative: hit.stackRelative === true,
          },
        ]
      : [];
  });
}

function volumeCarriesAlias(volumeName: string, alias: string): boolean {
  if (!alias) return false;
  if (volumeName === alias) return true;
  const tail = volumeName.slice(-(alias.length + 1));
  return tail === `_${alias}` || tail === `-${alias}`;
}

const EMPTY_BY_DESIGN: Record<string, string> = {
  "/data/configdb":
    "MongoDB only writes it as part of a sharded cluster, so a standalone leaves it empty.",
};

export function pairVolumes(
  source: NamedVolume[],
  target: NamedVolume[],
  opts: { singleData?: boolean } = {},
): Mapped<VolumePair[]> & { unclear: string[] } {
  const notes: string[] = [];
  const pairs: VolumePair[] = [];
  const takenTarget = new Set<string>();
  const takenSource = new Set<string>();

  for (const t of [...target].sort(
    (a, b) => (b.alias?.length ?? 0) - (a.alias?.length ?? 0),
  )) {
    if (!t.alias) continue;
    const hit = source.find(
      (s) =>
        !takenSource.has(s.name) &&
        (s.alias ? s.alias === t.alias : volumeCarriesAlias(s.name, t.alias!)),
    );
    if (!hit) continue;
    takenSource.add(hit.name);
    takenTarget.add(t.name);
    pairs.push({
      sourceVolume: hit.name,
      targetVolume: t.name,
      mountPath: hit.mountPath,
      note: null,
    });
  }

  const unclear: string[] = [];
  for (const s of [...source].sort(
    (a, b) =>
      Number(isAnonymousVolume(a.name)) - Number(isAnonymousVolume(b.name)),
  )) {
    if (takenSource.has(s.name)) continue;
    const rivals = source.filter(
      (o) =>
        !pairs.some((p) => p.sourceVolume === o.name) &&
        o.mountPath === s.mountPath &&
        (isAnonymousVolume(s.name) || !isAnonymousVolume(o.name)),
    );
    const fits = target.filter(
      (t) => !takenTarget.has(t.name) && t.mountPath === s.mountPath,
    );
    if (fits.length === 0) continue;
    // Guessing here would hand one service of the stack another one's data.
    if (rivals.length > 1 || fits.length > 1) {
      unclear.push(
        `${s.name} is mounted at ${s.mountPath} on {panel}, where more than one service of this stack keeps a volume, and nothing tells which of them it is here - it was not copied.`,
      );
      takenSource.add(s.name);
      continue;
    }
    takenTarget.add(fits[0].name);
    takenSource.add(s.name);
    pairs.push({
      sourceVolume: s.name,
      targetVolume: fits[0].name,
      mountPath: s.mountPath,
      note: null,
    });
  }

  if (
    pairs.length === 0 &&
    opts.singleData &&
    source.length === 1 &&
    target.length === 1
  ) {
    pairs.push({
      sourceVolume: source[0].name,
      targetVolume: target[0].name,
      mountPath: target[0].mountPath,
      note:
        `The data directory moved: {panel} mounted it at ${source[0].mountPath}, Deplo mounts ${target[0].mountPath}. ` +
        "The copy is still the right one - one data volume on each side, and Deplo pins the engine's data path to where it mounts it.",
    });
  }

  for (const s of source)
    if (
      !takenSource.has(s.name) &&
      !pairs.some((p) => p.sourceVolume === s.name) &&
      !isAnonymousVolume(s.name)
    )
      notes.push(
        `${s.name} is mounted at ${s.mountPath} on {panel}, but no volume of this app mounts that path.` +
          (EMPTY_BY_DESIGN[s.mountPath]
            ? ` ${EMPTY_BY_DESIGN[s.mountPath]}`
            : ""),
      );
  for (const t of target)
    if (!pairs.some((p) => p.targetVolume === t.name))
      notes.push(
        `${t.name} (${t.mountPath}) stays empty - nothing on {panel} is mounted there.`,
      );

  return { value: pairs, notes, unclear };
}
