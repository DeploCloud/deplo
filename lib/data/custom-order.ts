/** The ids given lead, the rest keep their order after them; unknown and repeated ones drop out. */
export function mergeOrder(orderedIds: string[], allIds: string[]): string[] {
  const valid = new Set(allIds);
  const next = new Set(orderedIds.filter((id) => valid.has(id)));
  for (const id of allIds) next.add(id);
  return [...next];
}

/** The placed ones in their order, then the newest. */
export function byRankThenNewest<T extends { id: string }>(
  rank: Map<string, number>,
  at: (item: T) => string,
): (a: T, b: T) => number {
  return (a, b) => {
    const ra = rank.get(a.id) ?? Infinity;
    const rb = rank.get(b.id) ?? Infinity;
    if (ra !== rb) return ra - rb;
    return at(a) < at(b) ? 1 : -1;
  };
}
