import type { Caller } from "@deplocloud/sdk/manifest";

export const LOCALES = ["en", "it", "es", "de", "fr", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];

export type State =
  "provisioning" | "active" | "suspended" | "closing" | "deleted" | "failed";
export type Job = "create" | "cleanup" | "plan" | "move";
export type Mode = "app" | "managed";
export type IpKind = "shared" | "dedicated";
export type LifecycleOp = "suspend" | "reactivate" | "close" | "cancel_close";
export type Owner = "billing" | "provider" | "deplo";

/** The codes of openapi.yaml. */
export const API_CODES = [
  "invalid_request",
  "invalid_key",
  "ip_not_allowed",
  "staff_account",
  "not_found",
  "service_not_found",
  "customer_not_found",
  "order_conflict",
  "email_in_use",
  "different_service_type",
  "plan_too_small",
  "service_not_ready",
  "service_failed",
  "service_closed",
  "service_not_closing",
  "service_moving",
  "customer_activated",
  "customer_no_access",
  "customer_shared",
  "suspended_by_staff",
  "app_in_another_team",
  "product_not_found",
  "addon_not_available",
  "invalid_value",
  "rate_limited",
  "no_capacity",
  "server_unreachable",
  "unavailable",
] as const;
export type ApiCode = (typeof API_CODES)[number];

/** Only for the pages. */
export const STAFF_CODES = [
  "not_in_this_state",
  "only_single_apps",
  "user_not_found",
  "user_already_linked",
  "already_exists",
  "asks_secret",
  "server_not_found",
  "address_not_found",
  "address_in_use",
  "address_is_main",
  "address_not_dedicated",
  "address_is_usual",
  "address_missing",
  "subnet_not_found",
  "subnet_in_use",
  "subnet_invalid",
  "subnet_refused",
  "integration_not_found",
  "integration_disabled",
  "callback_missing",
  "callback_not_approved",
  "callback_failed",
  "callback_refused",
  "callback_unresolved",
  "destinations_full",
  "admin_only",
  "name_taken",
  "link_missing",
  "email_not_sent",
] as const;
export type StaffCode = (typeof STAFF_CODES)[number];

export interface Refusal {
  code: ApiCode | StaffCode;
  /** For the provider's staff, in English: what happened and what to do. */
  message: string;
  owner: Owner;
  /** Seconds. */
  retryAfter?: number;
  /** The field of a form that does not hold. */
  field?: string;
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: Refusal };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const refuse = (
  code: Refusal["code"],
  owner: Owner,
  message: string,
  more: Pick<Refusal, "retryAfter" | "field"> = {},
): { ok: false; error: Refusal } => ({
  ok: false,
  error: { code, owner, message, ...more },
});

/** A function of the manifest: refusals are values, it never throws. */
export type Fn<I, O> = (input: I, who?: Caller) => Promise<Result<O>>;

/** At most PAGE_SIZE rows; `page` counts from 0. */
export interface Page<T> {
  rows: T[];
  page: number;
  more: boolean;
}
export const PAGE_SIZE = 50;

export const LIMIT_NAMES = [
  "cpu_millis",
  "memory_mb",
  "processes",
  "disk_gb",
  "backup_gb",
  "bandwidth_mbit",
  "apps",
  "databases",
] as const;
export type LimitName = (typeof LIMIT_NAMES)[number];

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
/** null is not sold. */
export type Limits = Record<LimitName, number | null>;

export const ADDON_NAMES = [...LIMIT_NAMES, "dedicated_ips"] as const;
export type AddonName = (typeof ADDON_NAMES)[number];
/** Quantities to add to the product. */
export type Addons = Partial<Record<AddonName, number>>;

export interface Sold extends Limits {
  ip_kind: IpKind;
  ip_count: number;
}

export interface CustomerInput {
  id: string;
  name: string;
  email: string;
  locale?: Locale;
}
export interface Order {
  order_id: string;
  product: string;
  customer: CustomerInput;
  addons: Addons;
  domain: string | null;
}

// One row type per table of db/schema.json. A `*_json` column is JSON as text.

export interface ProductRow extends Sold {
  /** What the billing sends as `product`; never changes. */
  id: string;
  name: string;
  active: boolean;
  mode: Mode;
  template_slug: string | null;
  variant_slug: string | null;
  /** Record<env, plain value>. */
  inputs_json: string;
  /** AddonName[]: the extras it sells. */
  addons_json: string;
  upgrade_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface IntegrationRow {
  id: string;
  name: string;
  type: "whmcs" | "custom";
  key_prefix: string;
  key_hash: string;
  callback_secret: string;
  /** string[]; empty lets every address in. */
  allowed_ips_json: string;
  per_minute: number;
  callback_url: string | null;
  /** Who sends the activation link. */
  activation_by: "deplo" | "billing";
  window_start: string;
  window_count: number;
  last_seen_at: string | null;
  callback_failed_at: string | null;
  disabled_at: string | null;
  created_at: string;
}

export interface CustomerRow {
  integration_id: string;
  billing_id: string;
  id: string;
  name: string;
  email: string;
  locale: Locale | null;
  user_id: string | null;
  user_intent_at: string | null;
  activated: boolean;
  /** The team of the single Apps, never the one of a Managed service. */
  team_id: string | null;
  /** The last name we gave it: another one means the customer renamed it. */
  team_name: string | null;
  team_intent_at: string | null;
  activation_expires_at: string | null;
  created_at: string;
}

export interface ServiceRow extends Sold {
  integration_id: string;
  order_id: string;
  id: string;
  /** customers.id, not the billing's number. */
  customer_id: string;
  request_hash: string;
  state: State;
  mode: Mode;
  product_id: string;
  product_name: string;
  template_slug: string | null;
  variant_slug: string | null;
  inputs_json: string;
  /** Addons: the quantities bought. */
  addons_json: string;
  domain: string | null;
  upgrade_url: string | null;
  job: Job | null;
  step: string | null;
  job_json: string | null;
  deadline_at: string | null;
  lease_token: string | null;
  lease_until: string;
  /** Runs in a row that died while working on it. */
  dead_runs: number;
  next_run_at: string;
  checked_at: string;
  server_id: string | null;
  team_id: string | null;
  /** The last name we gave the team of a Managed service. */
  team_name: string | null;
  app_id: string | null;
  app_name: string | null;
  url: string | null;
  pay_url: string | null;
  /** The last month each resource was warned of: `{"disk":"2026-12"}`. */
  warned_json: string;
  error_code: string | null;
  error_message: string | null;
  error_owner: Owner | null;
  created_at: string;
  ready_at: string | null;
  suspended_at: string | null;
  /** Who stopped it, while it is suspended or closing. When both did, staff. */
  suspended_by: "billing" | "staff" | null;
  delete_after: string | null;
  deleted_at: string | null;
}

export interface ServiceIpRow {
  service_id: string;
  customer_id: string;
  address: string;
  server_id: string;
  kind: IpKind;
  main: boolean;
  assignment_id: string | null;
  /** Who of the staff gave it by hand: it was not sold, and stays until the service closes. */
  given_by: string | null;
  created_at: string;
}

/** An address a service left and that Deplo still holds: it is given back when its server answers. */
export interface IpReleaseRow {
  assignment_id: string;
  service_id: string;
  server_id: string;
  address: string;
  asked_at: string;
  next_run_at: string;
}

export type CallbackType =
  | "service.ready"
  | "service.failed"
  | "service.usage_warning"
  | "service.deleted"
  | "service.address_changed"
  /** Staff acted from Deplo; never for what the billing asked. */
  | "service.state_changed"
  /** Staff try the connection: it carries no service. */
  | "connection.test";

export interface CallbackRow {
  id: string;
  integration_id: string;
  service_id: string | null;
  type: CallbackType;
  body: string;
  state: "queued" | "delivered" | "failed";
  attempts: number;
  next_at: string;
  expires_at: string;
  lease_token: string | null;
  lease_until: string;
  last_error: string | null;
  created_at: string;
  delivered_at: string | null;
}

export interface BillingRequestRow {
  id: string;
  at: string;
  integration_id: string | null;
  method: string;
  path: string;
  status: number;
  code: string | null;
  order_id: string | null;
  ip: string | null;
  /** Reads and refusals are counted in one row an hour. */
  count: number;
}

export interface StaffActionRow {
  id: string;
  at: string;
  user_id: string | null;
  user_name: string | null;
  action: string;
  target: string | null;
  detail: string | null;
}

/** What the API and the callbacks say of a service: `Service` of schemas.yaml. */
export interface ApiService {
  order_id: string;
  customer_id: string;
  state: State;
  mode: Mode;
  product: { id: string; name: string };
  addons: Addons;
  domain: string | null;
  url: string | null;
  ips: { address: string; kind: IpKind }[];
  team: string | null;
  app: string | null;
  staff_url: string;
  error: (Pick<Refusal, "message" | "owner"> & { code: string }) | null;
  created_at: string;
  ready_at: string | null;
  suspended_at: string | null;
  delete_after: string | null;
  deleted_at: string | null;
}

/** null is not measured. */
export interface ApiUsageMonth {
  /** YYYY-MM, UTC. */
  month: string;
  disk_mb: number | null;
  traffic_mb: number | null;
  cpu_millis: number | null;
  memory_mb: number | null;
}
export interface ApiUsage {
  order_id: string;
  sold: Partial<Record<LimitName, number>>;
  current_month: ApiUsageMonth;
  previous_month: ApiUsageMonth;
}

/** `ActivationLink` of schemas.yaml. */
export interface ActivationSent {
  sent_by: "deplo" | "billing";
  url: string | null;
  expires_at: string;
}

export type EmailTexts = Record<Locale, { subject: string; text: string }>;
