import assert from "node:assert/strict";
import { mock } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { dataOf } from "../src/engine/run";
import { budget } from "../src/shared/host";
import {
  all,
  insert,
  one,
  remove,
  type Rows,
  type Table,
} from "../src/shared/store";
import type {
  CallbackType,
  CustomerRow,
  ServiceRow,
} from "../src/shared/types";
import { problems } from "./contract";
import { aCustomer, aService, type HostingHost, hosting } from "./host";

export const NOW = Date.parse("2026-12-25T12:00:00.000Z");
/** Past the lease of a dead run, and the wait of any step. */
const MINUTE = 61_000;

export const PORTS = { template_slug: "minecraft", variant_slug: "java" };
export const MANAGED = {
  mode: "managed",
  template_slug: null,
  variant_slug: null,
  ip_kind: "dedicated",
} as const;

/** An order just accepted: the row, and nothing of it in Deplo. */
export const anOrder = (change: Partial<ServiceRow> = {}): ServiceRow =>
  aService({
    state: "provisioning",
    job: "create",
    step: null,
    job_json: JSON.stringify({ attempt: new Date().toISOString() }),
    next_run_at: new Date().toISOString(),
    team_id: null,
    app_id: null,
    app_name: null,
    url: null,
    ready_at: null,
    ...change,
  });
export const aNewCustomer = (change: Partial<CustomerRow> = {}) =>
  aCustomer({ team_id: null, team_name: null, ...change });

/** What Deplo answers when nobody knows whether the work was done; or its own no, with nothing done. */
type Fault = "UNAVAILABLE" | "INTERNAL" | "BAD_INPUT";

/** A host with a clock of its own, over a Deplo that says no as the real one does. */
export class Lab {
  readonly host: HostingHost = hosting();
  readonly deplo = this.host.deplo;
  /** How many times Deplo did each action. */
  readonly did = new Map<string, number>();
  /** How a deploy, or a move, ends. */
  ends: (appId: string) => "running" | "error" | null = () => "running";
  private asked = 0;
  private fault: { nth: number; done: boolean; code: Fault } | null = null;
  /** The action the fault fell on. */
  hit: string | null = null;

  constructor() {
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date"], now: NOW });
    for (const [action, answer] of Object.entries(this.host.answers)) {
      if (typeof answer !== "function") continue;
      this.host.answers[action] = (input: never) => {
        if (action === "hosting.settings.write") return answer(input);
        const hit = ++this.asked === this.fault?.nth;
        const no = () =>
          new DeploError(this.fault!.code, `${action} was lost.`);
        if (hit) this.hit = action;
        if (hit && !this.fault!.done) throw no();
        const value = answer(input);
        this.did.set(action, (this.did.get(action) ?? 0) + 1);
        if (hit) throw no();
        return value;
      };
    }
  }

  /** The nth action asked to Deplo from now on fails: with its work done, or not. */
  failNth(nth: number, done: boolean, code: Fault = "UNAVAILABLE"): void {
    this.asked = 0;
    this.fault = { nth, done, code };
  }

  run = <T>(fn: () => Promise<T>): Promise<T> => this.host.inside(fn);
  seed = (rows: { [T in Table]?: unknown[] }) =>
    this.run(async () => {
      for (const [table, list] of Object.entries(rows))
        for (const row of list)
          assert.ok(await insert(table as Table, row as never));
    });
  order = (service = anOrder(), customer = aNewCustomer()) =>
    this.seed({ customers: [customer], services: [service] });

  rows = <T extends Table>(table: T) =>
    this.run(async () => all(table)) as Promise<Rows[T][]>;
  service = (id = "svc_1") =>
    this.run(async () => (await one("services", { id }))!);
  customer = (id = "cus_1") =>
    this.run(async () => (await one("customers", { id }))!);
  ips = (id = "svc_1") =>
    this.run(async () => {
      const rows = await all("service_ips", { service_id: id });
      return rows.sort((a, b) => Number(b.main) - Number(a.main));
    });
  held = () => this.deplo.assignments.filter((a) => !a.releasedAt);

  /** The callbacks queued, each checked against the API's contract. */
  told = (type?: CallbackType) =>
    this.run(async () => {
      const rows = await all(
        "callbacks",
        {},
        { orderBy: [{ column: "created_at" }] },
      );
      for (const r of rows)
        assert.deepEqual(
          problems(
            r.type === "service.ready"
              ? "ServiceReadyEvent"
              : r.type === "service.usage_warning"
                ? "UsageWarningEvent"
                : "ServiceEvent",
            JSON.parse(r.body),
          ),
          [],
        );
      return rows.filter((r) => !type || r.type === type);
    });

  tick(ms = MINUTE): void {
    mock.timers.tick(ms);
    for (const a of this.deplo.apps.values()) {
      const end = a.status === "deploying" ? this.ends(a.id) : null;
      if (end) this.deplo.finish(a.id, end);
    }
    this.deplo.sweep();
  }

  private left = 0;
  died: string | null = null;
  /** The nth call from now on, of whichever run makes it, is the last its run makes. */
  dieAt(n: number): void {
    this.left = n;
  }
  /** One run, which may be the one that dies. */
  async life(run: () => Promise<unknown>): Promise<void> {
    if (this.left > 0) this.host.dieAfter(this.left);
    try {
      await run();
      if (this.left > 0) this.left -= this.host.calls.length;
    } catch (e) {
      if ((e as DeploError).code !== "TIMEOUT") throw e;
      this.left = 0;
      this.died = this.host.calls.at(-1)?.action ?? "";
    }
    // A run that ends right at that call did not die of it.
    if (this.left === 0) this.host.dieAfter(1e9);
  }

  /** What the worker does each minute, until no job is left. */
  async settle(minutes = 25): Promise<void> {
    for (let i = 0; i < minutes; i++) {
      this.tick();
      for (const s of ["advance", "reconcile"] as const) {
        await this.life(() => this.host.schedule(s));
        assert.ok(this.host.calls.length < 100, "a run stays under its calls");
      }
      const left = (await this.run(() => all("services"))).filter(
        // A lifecycle change half way is no job, but it is there.
        (s) => s.job ?? dataOf(s).op,
      );
      const owed = await this.rows("ip_releases");
      if (!left.length && !owed.length) return;
    }
    assert.fail("The job never ends.");
  }
}

export const time = () => budget(9_000);

/** The whole life of a job, once for each call it makes: the run that makes that call dies right after it. */
export async function everyDeath(
  setup: () => Promise<Lab>,
  start: (lab: Lab) => Promise<unknown>,
  check: (lab: Lab, where: string) => Promise<void>,
): Promise<string[]> {
  const seen: string[] = [];
  for (let n = 1; ; n++) {
    const lab = await setup();
    lab.dieAt(n);
    await lab.life(() => start(lab));
    await lab.settle();
    if (lab.died === null) return seen;
    seen.push(lab.died);
    await check(lab, `dead at call ${n}, ${lab.died}`);
  }
}

/** The same, with each action asked to Deplo failing once: its work done, then its work not done. `refused` is a no. */
export async function everyFault(
  setup: () => Promise<Lab>,
  start: (lab: Lab) => Promise<unknown>,
  check: (lab: Lab, where: string) => Promise<void>,
  refused = false,
): Promise<string[]> {
  const seen: string[] = [];
  const faults: [Fault, boolean][] = refused
    ? [["BAD_INPUT", false]]
    : [
        ["UNAVAILABLE", true],
        ["UNAVAILABLE", false],
        ["INTERNAL", true],
        ["INTERNAL", false],
      ];
  for (const [code, done] of faults)
    for (let n = 1; ; n++) {
      const lab = await setup();
      lab.failNth(n, done, code);
      // Asked before anything is written, it throws: the worker answers 503.
      await start(lab).catch((e: DeploError) => {
        if (e.code !== code) throw e;
      });
      await lab.settle();
      const how = done ? "lost" : "failed";
      await check(lab, `${lab.hit} ${how} at ${n}, ${code}`);
      if (!lab.hit) break;
      seen.push(lab.hit);
    }
  return seen;
}

/** A service that is up, made by the engine itself; `more` are other orders of the same customer. */
export async function anActive(
  change: Partial<ServiceRow> = {},
  ...more: Partial<ServiceRow>[]
): Promise<Lab> {
  const lab = new Lab();
  await lab.order(anOrder(change));
  await lab.settle();
  for (const [i, other] of more.entries()) {
    const n = i + 2;
    await lab.seed({
      services: [
        anOrder({ id: `svc_${n}`, order_id: `${1041 + n}`, ...other }),
      ],
    });
    await lab.settle();
  }
  assert.equal((await lab.service()).state, "active");
  await lab.run(() => remove("callbacks", { attempts: { gte: 0 } }));
  lab.did.clear();
  return lab;
}
