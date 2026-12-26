import type { InstanceTemplate } from "@deplocloud/sdk/manifest";
import { attempt, type Attempt } from "../shared/host";
import { logStaff } from "../shared/log";
import { all, insert, one, update } from "../shared/store";
import {
  ADDON_NAMES,
  type Fn,
  LIMIT_NAMES,
  type LimitName,
  type Mode,
  ok,
  type ProductRow,
  refuse,
  type Refusal,
  type Result,
} from "../shared/types";
import { isLink } from "../shared/url";

/** The smallest and the largest a team can be given: the ranges of `teams.quota`, none below 1. */
const LIMIT_RANGES: Record<LimitName, [min: number, max: number]> = {
  cpu_millis: [10, 1_024_000],
  memory_mb: [64, 16_777_216],
  processes: [16, 4_194_304],
  disk_gb: [1, 1_048_576],
  backup_gb: [1, 1_048_576],
  bandwidth_mbit: [1, 1_000_000],
  apps: [1, 100_000],
  databases: [1, 100_000],
};
/** One App has a lower ceiling than a team: MEM_MB_MAX and CPU_MILLI_MAX of `apps.configure`. */
const APP_MOST: Partial<Record<LimitName, number>> = {
  cpu_millis: 512_000,
  memory_mb: 1_048_576,
};
export function rangeOf(mode: Mode, limit: LimitName): [number, number] {
  const [min, max] = LIMIT_RANGES[limit];
  return [min, (mode === "app" && APP_MOST[limit]) || max];
}
export const MAX_IPS = 100;

export type ProductInput = Omit<
  ProductRow,
  "active" | "created_at" | "updated_at"
>;

const invalid = (field: string, message: string) =>
  refuse("invalid_value", "provider", message, { field });
const noProduct = () =>
  refuse("product_not_found", "provider", "There is no such product.");
const noCatalog = () =>
  refuse(
    "unavailable",
    "deplo",
    "The list of apps did not answer. Try again in a minute.",
  );

const isIn = <T>(list: readonly T[], v: unknown): v is T =>
  list.includes(v as T);
const isWhole = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

function parsed(text: unknown): unknown {
  try {
    return JSON.parse(String(text));
  } catch {
    return undefined;
  }
}

/** What the product installs, as the catalog has it now. */
async function checkApp(
  p: Pick<
    ProductRow,
    "template_slug" | "variant_slug" | "inputs_json" | "ip_kind"
  >,
): Promise<Result<{ inputs_json: string }>> {
  if (typeof p.template_slug !== "string" || !p.template_slug)
    return invalid("template_slug", "Pick the app this product sells.");
  const read: Attempt<InstanceTemplate[]> = await attempt("templates.read", {
    templateSlug: p.template_slug,
  });
  if (read.code && read.code !== "NOT_FOUND" && read.code !== "BAD_INPUT")
    return noCatalog();
  const template = read.value?.[0];
  if (!template)
    return invalid("template_slug", "This app is not in the catalog anymore.");
  const variant = template.variants.find((v) => v.slug === p.variant_slug);
  if (!variant)
    return invalid("variant_slug", "Pick a version of the app to sell.");
  if (variant.inputs.some((i) => i.secret))
    return refuse(
      "asks_secret",
      "provider",
      "This app asks for a secret, and an order has no place for one.",
      { field: "variant_slug" },
    );
  const given = (parsed(p.inputs_json) ?? {}) as Record<string, unknown>;
  const inputs: Record<string, string> = {};
  for (const { env } of variant.inputs) {
    const v = given[env];
    if (typeof v !== "string" || !v.trim() || v.length > 65_536)
      return invalid(`inputs.${env}`, `The app needs a value for ${env}.`);
    inputs[env] = v;
  }
  if (variant.publishesPorts && p.ip_kind !== "dedicated")
    return invalid(
      "ip_kind",
      "This app opens ports, so it needs a dedicated address.",
    );
  return ok({ inputs_json: JSON.stringify(inputs) });
}

/** The product as it is written; the first field that does not hold is the refusal. */
async function checked(p: ProductInput): Promise<Result<ProductInput>> {
  if (typeof p.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(p.id))
    return invalid("id", "Use small letters, numbers and dashes, 64 at most.");
  const name = String(p.name ?? "").trim();
  if (!name || name.length > 100)
    return invalid("name", "Give a name of 100 letters at most.");
  if (!isIn(["app", "managed"], p.mode))
    return invalid("mode", "Pick what the product sells.");
  if (!isIn(["shared", "dedicated"], p.ip_kind))
    return invalid("ip_kind", "Pick a shared or a dedicated address.");
  if (p.ip_kind === "dedicated" && !isWhole(p.ip_count, 1, MAX_IPS))
    return invalid("ip_count", `Give a number from 1 to ${MAX_IPS}.`);

  const limits = {} as Record<LimitName, number | null>;
  for (const limit of LIMIT_NAMES) {
    const [min, max] = rangeOf(p.mode, limit);
    limits[limit] = p[limit] ?? null;
    if (limits[limit] !== null && !isWhole(limits[limit], min, max))
      return invalid(limit, `Give a whole number from ${min} to ${max}.`);
  }

  const addons = parsed(p.addons_json);
  if (!Array.isArray(addons) || !addons.every((a) => isIn(ADDON_NAMES, a)))
    return invalid("addons_json", "One of the extras does not exist.");

  const upgrade_url = p.upgrade_url || null;
  if (upgrade_url !== null && !isLink(upgrade_url))
    return invalid("upgrade_url", "The link must start with https://.");

  let app = {
    template_slug: null as string | null,
    variant_slug: null as string | null,
    inputs_json: "{}",
  };
  if (p.mode === "app") {
    const found = await checkApp(p);
    if (!found.ok) return found;
    const { template_slug, variant_slug } = p;
    app = { template_slug, variant_slug, ...found.value };
  }
  return ok({
    id: p.id,
    name,
    mode: p.mode,
    ...app,
    ...limits,
    ip_kind: p.ip_kind,
    ip_count: p.ip_kind === "dedicated" ? p.ip_count : 1,
    addons_json: JSON.stringify(ADDON_NAMES.filter((a) => addons.includes(a))),
    upgrade_url,
  });
}

const list: Fn<Record<string, never>, ProductRow[]> = async () =>
  ok(
    (await all("products", undefined, {
      orderBy: [{ column: "name" }, { column: "id" }],
      limit: 1000,
    })) as ProductRow[],
  );

const templates: Fn<Record<string, never>, InstanceTemplate[]> = async () => {
  const read = await attempt("templates.read", {});
  return read.code ? noCatalog() : ok(read.value);
};

const exists = () =>
  refuse(
    "already_exists",
    "provider",
    "There is already a product with this id.",
    { field: "id" },
  );

/** `create` says which of the two the person meant: a new product never replaces another. */
const save: Fn<
  { product: ProductInput; create?: boolean },
  ProductRow
> = async ({ product, create }, who) => {
  const good = await checked(product);
  if (!good.ok) return good;
  const p = good.value;
  const old = await one("products", { id: p.id });
  if (old && create) return exists();
  if (!old && create === false) return noProduct();

  const updated_at = new Date().toISOString();
  if (!old) {
    const row = { ...p, active: false, created_at: updated_at, updated_at };
    if (!(await insert("products", row))) return exists();
    await logStaff(who, "products.save", p.id, "created");
    return ok(row);
  }
  const changed = (Object.keys(p) as (keyof ProductInput)[]).filter(
    (k) => p[k] !== old[k],
  );
  if (!changed.length) return ok(old);
  await update("products", { id: p.id }, { ...p, updated_at });
  await logStaff(
    who,
    "products.save",
    p.id,
    `changed: ${changed.map((k) => k.replace("_json", "")).join(", ")}`,
  );
  return ok({ ...old, ...p, updated_at });
};

const activate: Fn<{ id: string; active: boolean }, null> = async (
  { id, active },
  who,
) => {
  const product = await one("products", { id });
  if (!product) return noProduct();
  if (active && product.mode === "app") {
    // The catalog may have changed since the product was saved.
    const app: { ok: boolean; error?: Refusal } = await checkApp(product);
    if (app.error) return { ok: false, error: app.error };
  }
  await update(
    "products",
    { id },
    { active, updated_at: new Date().toISOString() },
  );
  await logStaff(who, "products.activate", id, active ? "on" : "off");
  return ok(null);
};

export const functions = {
  "products.list": list,
  "products.templates": templates,
  "products.save": save,
  "products.activate": activate,
};
