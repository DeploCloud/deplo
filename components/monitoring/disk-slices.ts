export interface DiskWorkloadRow {
  id: string;
  kind: string;
  name: string;
  logo: string | null;
  logoTone: string | null;
  engine: string | null;
  href: string | null;
  bytes: number;
}

export type DiskSlice = {
  key: string;
  label: string;
  bytes: number;
  color: string;
  kind: "workload" | "others" | "cleanable" | "system" | "free";
  workload?: DiskWorkloadRow;
};

const TOP = 3;
const TOP_COLORS = ["var(--chart-4)", "var(--chart-3)", "var(--violet)"];
const sum = (rows: DiskWorkloadRow[]) => rows.reduce((t, r) => t + r.bytes, 0);

// The biggest apps by name, the rest together, what a cleanup frees, the system, then what is free.
export function diskSlices({
  workloads,
  cleanable,
  used,
  total,
}: {
  workloads: DiskWorkloadRow[];
  cleanable: number | null;
  used: number;
  total: number;
}): DiskSlice[] {
  const top = workloads.slice(0, TOP);
  const rest = workloads.slice(TOP);
  const apps = Math.min(sum(workloads), used);
  const clean = Math.max(0, Math.min(cleanable ?? 0, used - apps));
  const slices: DiskSlice[] = top.map((w, i) => ({
    key: w.id,
    label: w.name,
    bytes: w.bytes,
    color: TOP_COLORS[i],
    kind: "workload",
    workload: w,
  }));
  if (rest.length > 0)
    slices.push({
      key: "others",
      label:
        rest.length === 1
          ? "1 other app or database"
          : `${rest.length} other apps and databases`,
      bytes: sum(rest),
      color: "var(--chart-5)",
      kind: "others",
    });
  if (clean > 0)
    slices.push({
      key: "cleanable",
      label: "Can be cleaned up",
      bytes: clean,
      color: "var(--chart-1)",
      kind: "cleanable",
    });
  slices.push(
    {
      key: "system",
      label: "System and images in use",
      bytes: Math.max(0, used - apps - clean),
      color: "var(--ring)",
      kind: "system",
    },
    {
      key: "free",
      label: "Free",
      bytes: Math.max(0, total - used),
      color: "var(--secondary)",
      kind: "free",
    },
  );
  return slices;
}
