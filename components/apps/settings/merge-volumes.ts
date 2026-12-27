import type { VolumeMount } from "@/lib/types/container";

const same = (a: VolumeMount, b: VolumeMount) =>
  JSON.stringify(a) === JSON.stringify(b);

/** An edit in progress over a list the server changed: what was edited here stays, the rest follows. */
export function mergeVolumes(
  draft: VolumeMount[],
  before: VolumeMount[],
  server: VolumeMount[],
): VolumeMount[] {
  const was = new Map(before.map((v) => [v.id, v]));
  const now = new Map(server.map((v) => [v.id, v]));
  const kept = draft.flatMap((v) => {
    const old = was.get(v.id);
    if (!old || !same(v, old)) return [v];
    const current = now.get(v.id);
    return current ? [current] : [];
  });
  const mine = new Set(draft.map((v) => v.id));
  return [...kept, ...server.filter((v) => !was.has(v.id) && !mine.has(v.id))];
}
