import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Answers, DeploError, FakeHost } from "@deplocloud/sdk/test";
import { loadPanel } from "../src/shared/service";
import type {
  CustomerRow,
  ProductRow,
  ServiceIpRow,
  ServiceRow,
} from "../src/shared/types";
import * as worker from "../src/worker";
import { Deplo } from "./deplo";

export const ROOT = join(import.meta.dirname, "..");
export const json = (path: string) =>
  JSON.parse(readFileSync(join(ROOT, path), "utf8"));

type Handler = (...args: unknown[]) => unknown;
const never = () => new Promise<never>(() => {});

export class HostingHost extends FakeHost {
  readonly deplo: Deplo;
  private lost: string[] = [];
  private stopAfter: number | null = null;
  private broken: DeploError | null = null;
  /** Ends the run that is going on, as its time would: for an answer that hangs. */
  die: () => void = () => {};

  constructor(answers: Answers = {}) {
    const deplo = new Deplo();
    super({
      manifest: json("manifest.json"),
      db: json("db/schema.json"),
      answers: { ...deplo.answers, ...answers },
    });
    this.deplo = deplo;
    this.worker = Object.fromEntries(
      Object.entries(worker).map(([group, handlers]) => [
        group,
        Object.fromEntries(
          Object.entries(handlers as Record<string, Handler>).map(
            ([name, run]) => [name, this.watched(run)],
          ),
        ),
      ]),
    ) as FakeHost["worker"];
  }

  /** The next call of `action` does its work, then fails as if the answer never came. */
  loseAnswer(action: string): void {
    this.lost.push(action);
  }

  /** Asked at every call: true loses its answer, with the work done. */
  loses: (action: string) => boolean = () => false;

  /** The next run ends at its nth call: that call does its work, and nothing after it happens. */
  dieAfter(n: number): void {
    this.stopAfter = n;
  }

  /** Every storage call fails with this from now on; null repairs it. */
  breakStorage(
    message: string | null,
    code: DeploError["code"] = "UNAVAILABLE",
  ): void {
    this.broken = message === null ? null : new DeploError(code, message);
  }

  /** Over the quota Deplo refuses every write, and says CONFLICT as for a key that is taken. */
  full = false;

  /** Runs `fn` as one run of the worker, for code no function of the manifest reaches alone. */
  async inside<T>(fn: () => Promise<T> | T): Promise<T> {
    let value: T | undefined;
    const { worker: whole } = this;
    this.worker = {
      ...whole,
      schedules: {
        ...whole.schedules,
        advance: this.watched(async () => {
          await loadPanel();
          value = await fn();
        }),
      },
    };
    try {
      await this.schedule("advance");
    } finally {
      this.worker = whole;
    }
    return value as T;
  }

  private watched(run: Handler): Handler {
    return (...args) => {
      const real = globalThis.__deplo;
      const stopAfter = this.stopAfter;
      this.stopAfter = null;
      let calls = 0;
      let over = false;
      let end: (e: DeploError) => void;
      const died = new Promise<never>((_, reject) => {
        end = reject;
      });
      died.catch(() => {});
      this.die = () => {
        over = true;
        end(new DeploError("TIMEOUT", "The run died."));
      };
      globalThis.__deplo = {
        call: async (action, input) => {
          if (over) return never();
          if (this.broken && action.startsWith("storage.")) throw this.broken;
          if (
            this.full &&
            /^storage\.(write|insert|update)$/.test(action as string)
          )
            throw new DeploError("CONFLICT", "Storage quota exceeded.");
          const last = ++calls === stopAfter;
          const settled = await real.call(action, input).then(
            (value) => () => value,
            (e: unknown) => () => {
              throw e;
            },
          );
          if (last) this.die();
          if (over) return never();
          const lost = this.lost.indexOf(action);
          if (lost >= 0) this.lost.splice(lost, 1);
          else if (!this.loses(action)) return settled();
          throw new DeploError(
            "UNAVAILABLE",
            `The answer of ${action} was lost.`,
          );
        },
      };
      return Promise.race([Promise.resolve().then(() => run(...args)), died]);
    };
  }
}

/** A host with the whole worker over a small Deplo; `answers` replace the Deplo's own. */
/** One instant however it is written: Deplo's tables say +00:00, an action's answer Z. */
export const utc = (at: string | null | undefined) =>
  at ? new Date(at).toISOString() : at;

export const hosting = (answers?: Answers) => new HostingHost(answers);

/** One request of a billing. `path` is what follows /v1, query included. */
export async function billing(
  host: HostingHost,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
  key?: string,
  ip = "192.0.2.50",
) {
  const [pathname, search = ""] = path.split("?");
  const answer = await host.webhook("billing", {
    method,
    path: `v1${pathname}`,
    query: Object.fromEntries(new URLSearchParams(search)),
    headers: {
      host: "panel.example.com",
      ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
    },
    body:
      body === undefined
        ? ""
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
    ip,
  });
  return {
    status: answer!.status,
    headers: answer!.headers ?? {},
    // The tests read any field of it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json: (answer!.body ? JSON.parse(answer!.body) : null) as any,
  };
}

const AT = "2026-12-25T10:00:00.000Z";
const LIMITS = {
  cpu_millis: 1000,
  memory_mb: 2048,
  processes: null,
  disk_gb: 10,
  backup_gb: null,
  bandwidth_mbit: null,
  apps: null,
  databases: null,
};

export const aProduct = (change: Partial<ProductRow> = {}): ProductRow => ({
  id: "n8n-small",
  name: "n8n Small",
  active: true,
  mode: "app",
  template_slug: "n8n",
  variant_slug: "small",
  inputs_json: "{}",
  ...LIMITS,
  ip_kind: "shared",
  ip_count: 1,
  addons_json: "[]",
  upgrade_url: null,
  created_at: AT,
  updated_at: AT,
  ...change,
});

export const aCustomer = (change: Partial<CustomerRow> = {}): CustomerRow => ({
  integration_id: "int_1",
  billing_id: "55",
  id: "cus_1",
  name: "Mario Rossi",
  email: "mario@example.com",
  locale: "it",
  user_id: null,
  user_intent_at: null,
  activated: false,
  team_id: "team_1",
  team_name: "Mario Rossi apps",
  team_intent_at: null,
  activation_expires_at: null,
  created_at: AT,
  ...change,
});

export const aService = (change: Partial<ServiceRow> = {}): ServiceRow => ({
  integration_id: "int_1",
  order_id: "1042",
  id: "svc_1",
  customer_id: "cus_1",
  request_hash: "hash",
  state: "active",
  mode: "app",
  product_id: "n8n-small",
  product_name: "n8n Small",
  template_slug: "n8n",
  variant_slug: "small",
  inputs_json: "{}",
  ...LIMITS,
  ip_kind: "shared",
  ip_count: 1,
  addons_json: "{}",
  domain: null,
  upgrade_url: null,
  job: null,
  step: null,
  job_json: null,
  deadline_at: null,
  lease_token: null,
  lease_until: "1970-01-01T00:00:00.000Z",
  dead_runs: 0,
  next_run_at: AT,
  checked_at: AT,
  server_id: "srv_1",
  team_id: "team_1",
  team_name: null,
  app_id: "app_1",
  app_name: "n8n",
  url: "https://n8n.apps.example.com",
  pay_url: null,
  warned_json: "{}",
  error_code: null,
  error_message: null,
  error_owner: null,
  created_at: AT,
  ready_at: AT,
  suspended_at: null,
  suspended_by: null,
  delete_after: null,
  deleted_at: null,
  ...change,
});

export const anIp = (change: Partial<ServiceIpRow> = {}): ServiceIpRow => ({
  service_id: "svc_1",
  customer_id: "cus_1",
  address: "203.0.113.10",
  server_id: "srv_1",
  kind: "shared",
  main: true,
  assignment_id: null,
  given_by: null,
  created_at: AT,
  ...change,
});
