import type { Plan, PlanServer } from "./types";

export function twinAt<
  M extends { sourceId: string; ipAddress: string | null },
>(machines: M[], sourceId: string, address: string): M | null {
  const a = address.trim().toLowerCase();
  if (!a) return null;
  return (
    machines.find(
      (m) => m.sourceId !== sourceId && m.ipAddress?.trim().toLowerCase() === a,
    ) ?? null
  );
}

// Each team names only the machines its own services run on.
export function everyMachine(plans: Pick<Plan, "servers">[]): PlanServer[] {
  const seen = new Map<string, PlanServer>();
  for (const m of plans.flatMap((p) => p.servers))
    if (!seen.has(m.sourceId)) seen.set(m.sourceId, m);
  return [...seen.values()];
}
