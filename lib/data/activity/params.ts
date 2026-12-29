import type {
  ActivityParamValue,
  StoredActivityParams,
} from "../../types/activity";

export interface ActivityParamRow {
  name: string;
  kind: string;
  value: string;
}

type Plain = string | number | Date;

function plainRow(name: string, v: Plain): ActivityParamRow {
  if (v instanceof Date) return { name, kind: "d", value: v.toISOString() };
  if (typeof v === "number") return { name, kind: "n", value: String(v) };
  return { name, kind: "s", value: v };
}

function plainValue(row: ActivityParamRow): Plain {
  if (row.kind === "n") return Number(row.value);
  if (row.kind === "d") return new Date(row.value);
  return row.value;
}

// A quoted error's own params ride as `name.param`.
export function encodeActivityParams(
  params: StoredActivityParams,
): ActivityParamRow[] {
  const rows: ActivityParamRow[] = [];
  for (const [name, v] of Object.entries(params)) {
    if (!isError(v)) {
      rows.push(plainRow(name, v));
      continue;
    }
    rows.push({ name, kind: "e", value: v.error });
    for (const [k, iv] of Object.entries(v.params))
      rows.push(plainRow(`${name}.${k}`, iv));
  }
  return rows;
}

function isError(
  v: ActivityParamValue,
): v is Exclude<ActivityParamValue, Plain> {
  return typeof v === "object" && !(v instanceof Date);
}

export function decodeActivityParams(
  rows: ActivityParamRow[],
): StoredActivityParams {
  const out: StoredActivityParams = {};
  for (const row of rows.filter((r) => !r.name.includes(".")))
    out[row.name] =
      row.kind === "e" ? { error: row.value, params: {} } : plainValue(row);
  for (const row of rows) {
    const dot = row.name.indexOf(".");
    if (dot < 0) continue;
    const parent = out[row.name.slice(0, dot)];
    if (parent && isError(parent))
      parent.params[row.name.slice(dot + 1)] = plainValue(row);
  }
  return out;
}
