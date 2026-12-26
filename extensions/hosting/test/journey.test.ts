import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { dataOf } from "../src/engine/run";
import { all } from "../src/shared/store";
import type {
  CallbackType,
  LifecycleOp,
  Mode,
  Result,
  State,
} from "../src/shared/types";
import type { IntegrationView } from "../src/staff/integrations";
import type { Overview } from "../src/staff/overview";
import type { ServiceDetail, ServiceShown } from "../src/staff/services";
import { ask } from "./api-helpers";
import { problems } from "./contract";
import { aProduct, hosting, utc } from "./host";
import { value } from "./sold";

const START = Date.parse("2026-12-25T12:00:00.000Z");
const MINUTE = 61_000;
const DAY = 24 * 3600_000;
const PAY = "https://billing.example.com/invoices/1";
/** One seed alone: `JOURNEY_SEED=7`. */
const SEEDS = process.env.JOURNEY_SEED
  ? [Number(process.env.JOURNEY_SEED)]
  : Array.from({ length: 40 }, (_, i) => i + 1);
/** The chance that a call is the one its run hears nothing from. */
const LOSS = 0.12;

after(() => mock.timers.reset());

/** mulberry32: the same seed, the same journey. */
function dice(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const APP = { ...aProduct(), addons_json: '["dedicated_ips"]' };
const PACK = {
  ...APP,
  id: "pack-small",
  name: "Pack Small",
  mode: "managed" as const,
  template_slug: null,
  variant_slug: null,
  ip_kind: "dedicated" as const,
  apps: 5,
};
const BIG = { cpu_millis: 2000, memory_mb: 4096, disk_gb: 20 };
const PRODUCTS = [
  APP,
  { ...APP, ...BIG, id: "n8n-large", name: "n8n Large" },
  PACK,
  { ...PACK, ...BIG, id: "pack-large", name: "Pack Large" },
];

interface Notice {
  id: string;
  type: CallbackType;
  service: { state: State };
}

/** One customer, one billing and one Deplo, where every run loses the answer of one call. */
class Journey {
  readonly lost: string[] = [];
  private readonly sent: string[] = [];
  private readonly roll: () => number;
  private readonly host = hosting({
    "net.fetch": ({ body }: { body: string }) => {
      this.sent.push(body);
      return { status: 200, headers: {}, body: "", truncated: false };
    },
  });
  private readonly deplo = this.host.deplo;
  private readonly empty = this.rooms();
  private key = "";
  private heard = new Set<string>();
  private users = 0;
  private deploys = 0;
  private stoppedByStaff = false;
  private ends: "running" | "error" | null = "running";

  constructor(seed: number) {
    this.roll = dice(seed);
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date"], now: START });
    const add = this.deplo.addUser.bind(this.deplo);
    this.deplo.addUser = (user) => {
      this.users++;
      return add(user);
    };
    const deploy = this.host.answers["apps.deploy"] as (i: unknown) => unknown;
    this.host.answers["apps.deploy"] = (input: unknown) => {
      this.deploys++;
      return deploy(input);
    };
  }

  private rooms() {
    const read = this.deplo.answers["servers.capacity"] as () => unknown;
    return structuredClone(read());
  }

  /** One run of the worker, without the answer of a call taken at random. */
  private async run<T>(what: string, go: () => Promise<T>): Promise<T> {
    let over = false;
    this.host.loses = (action) => {
      if (over || this.roll() >= LOSS) return false;
      over = true;
      this.lost.push(`${what}: ${action}`);
      return true;
    };
    try {
      return await go();
    } finally {
      this.host.loses = () => false;
      assert.ok(this.host.calls.length < 100, `${what}: a run has 100 calls`);
    }
  }

  private async minute(): Promise<void> {
    mock.timers.tick(MINUTE);
    for (const a of this.deplo.apps.values())
      if (a.status === "deploying" && this.ends)
        this.deplo.finish(a.id, this.ends);
    this.deplo.sweep();
    for (const s of ["advance", "callbacks", "reconcile"] as const)
      await this.run(s, () => this.host.schedule(s));
    assert.ok(this.deplo.users.size <= 1, "one customer is one user");
  }

  /** Repeats what was not answered, at once or a minute later, as the contract says. */
  private async insist<T>(go: () => Promise<T | null>): Promise<T> {
    for (let i = 0; i < 200; i++) {
      const answer = await go();
      if (answer !== null) return answer;
      if (this.roll() < 0.5) mock.timers.tick(5_000);
      else await this.minute();
    }
    throw new Error("It never answers.");
  }

  /** The billing, which repeats a 503 as it is. */
  async bill(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    refused?: string,
  ) {
    return this.insist(async () => {
      const got = await this.run(`${method} ${path}`, () =>
        ask(this.host, method, path, body, this.key),
      );
      if (got.status === 503) return null;
      if (refused) {
        assert.equal(got.json.error?.code, refused, `${method} ${path}`);
        return got.json;
      }
      assert.ok(
        got.status < 300,
        `${method} ${path}: ${got.status} ${JSON.stringify(got.json)}`,
      );
      return got.json;
    });
  }

  /** Staff, who press again, and look at the page when the button is gone. */
  private async click(id: string, op: LifecycleOp, state: State) {
    await this.insist(async () => {
      const done = await this.run(`staff ${op}`, () =>
        this.host.call<Result<ServiceShown>>("services.lifecycle", {
          serviceId: id,
          op,
        }),
      );
      if (done.ok) return done;
      const page = await this.run("services.read", () =>
        this.host.call<Result<ServiceDetail>>("services.read", { id }),
      );
      return page.ok && page.value.service.state === state ? page : null;
    });
  }

  /** Whoever of the two does it; what staff do, the billing is told. */
  async change(order: string, id: string, op: LifecycleOp, state: State) {
    const billing = this.roll() < 0.5;
    if (op === "suspend") this.stoppedByStaff = !billing;
    const no = billing && op === "reactivate" && this.stoppedByStaff;
    if (billing) {
      const path = {
        suspend: "suspend",
        reactivate: "unsuspend",
        close: "terminate",
        cancel_close: "cancel-termination",
      }[op];
      await this.bill(
        "POST",
        `/services/${order}/${path}`,
        op === "suspend" ? { pay_url: PAY } : undefined,
        no ? "suspended_by_staff" : undefined,
      );
      if (!no) return this.settle();
    }
    await this.click(id, op, state);
    const [told] = await this.settle("service.state_changed");
    assert.equal(told.service.state, state);
  }

  /** Minutes go by until nothing is left to do, and the billing has heard these events and no other. */
  async settle(...types: CallbackType[]): Promise<Notice[]> {
    const news = () =>
      [...new Set(this.sent)]
        .map((body) => JSON.parse(body) as Notice)
        .filter((n) => !this.heard.has(n.id));
    // Whether an extra IP is told as well waits for the operator.
    const told = () =>
      news().filter((n) => n.type !== "service.address_changed");
    for (let i = 0; ; i++) {
      const left = await this.host.inside(async () => [
        ...(await all("services")).filter((s) => s.job ?? dataOf(s).op),
        ...(await all("callbacks", { state: "queued" })),
      ]);
      if (!left.length && i && told().length >= types.length) break;
      assert.ok(
        i < 60,
        `It never ends: ${types.join()} not told, or ${JSON.stringify(left)}`,
      );
      await this.minute();
    }
    const heard = told();
    assert.deepEqual(
      heard.map((n) => n.type),
      types,
      "what the billing is told",
    );
    for (const n of news()) {
      const schema =
        n.type === "service.ready" ? "ServiceReadyEvent" : "ServiceEvent";
      assert.deepEqual(problems(schema, n), []);
      this.heard.add(n.id);
    }
    return heard;
  }

  /** A notice goes again only when its answer was lost, word for word. */
  private heardOnce() {
    const again = this.sent.length - new Set(this.sent).size;
    const unanswered = this.lost.filter((l) => l === "callbacks: net.fetch");
    assert.equal(new Set(this.sent).size, this.heard.size, "one body an event");
    assert.equal(again, unanswered.length, "a notice that was heard goes once");
  }

  /** An order whose App never starts, which staff close: nothing is left, and sent again it stays closed. */
  async givenUp(order: string): Promise<void> {
    this.users = this.deploys = 0;
    // Not before the billing has its answer: a request repeated after the failure is a new attempt.
    this.ends = null;
    const request = {
      order_id: order,
      product: APP.id,
      customer: { id: "55", name: "Mario Rossi", email: "mario@example.com" },
    };
    await this.bill("POST", "/services", request);
    this.ends = "error";
    await this.settle("service.failed");
    this.ends = "running";
    const { id } = await this.host.inside(
      async () => (await all("services", { order_id: order }))[0],
    );
    await this.click(id, "close", "deleted");
    await this.settle("service.deleted");
    const again = await this.bill("POST", "/services", request);
    assert.equal(again.state, "deleted");
    await this.settle();
    // The next order looks at the account and the team the customer had, and finds them gone.
    await this.nothingLeft();
  }

  /** The provider, before the first order: nothing is lost here. */
  async open(): Promise<void> {
    const staff = async <T>(fn: string, input: object) =>
      value(await this.host.call<Result<T>>(fn, input));
    await staff("settings.save", { maxWaitMinutes: 60 });
    for (const product of PRODUCTS) {
      await staff("products.save", { product });
      await staff("products.activate", { id: product.id, active: true });
    }
    const { id } = await staff<IntegrationView>("integrations.save", {
      name: "Main billing",
      type: "whmcs",
      allowedIps: [],
      perMinute: 120,
      callbackUrl: "https://billing.example.com/callback.php",
      allowPrivate: false,
      activationBy: "deplo",
    });
    this.key = (
      await staff<{ key: string }>("integrations.new_key", { id })
    ).key;
  }

  /** What the billing reads and what Deplo has, side by side. */
  private async is(order: string, state: State, sold = APP, extra = 0) {
    const said = await this.bill("GET", `/services/${order}`);
    assert.equal(said.state, state);
    const [team, ...teams] = this.deplo.teams.values();
    const [app, ...apps] = this.deplo.apps.values();
    assert.deepEqual([teams, apps], [[], []], "one of each");
    assert.equal(!!app, sold.mode === "app");
    const thing = app ?? team;
    assert.equal(thing.suspendedAt === null, state === "active");
    assert.equal(thing.closesAt, utc(said.delete_after));
    assert.deepEqual(
      [team.quota?.cpuMillis, team.quota?.memoryMb, team.quota?.diskGb],
      [sold.cpu_millis, sold.memory_mb, sold.disk_gb],
      "the team has what was sold",
    );
    if (app)
      assert.deepEqual(app.resources, {
        cpuMilli: sold.cpu_millis,
        memoryMb: sold.memory_mb,
      });
    const held = this.deplo.assignments.filter((a) => !a.releasedAt);
    assert.equal(held.length, (sold.ip_kind === "shared" ? 0 : 1) + extra);
    assert.ok(held.every((a) => a.appId === (app?.id ?? null)));
    const dedicated = said.ips.filter(
      (ip: { kind: string }) => ip.kind === "dedicated",
    );
    assert.deepEqual(
      dedicated.map((ip: { address: string }) => ip.address).sort(),
      held.map((a) => a.address).sort(),
    );
    if (!held.length) assert.equal(said.ips.length, 1, "the shared one");
  }

  async buy(mode: Mode, order: string): Promise<void> {
    const [small, large] = PRODUCTS.filter((p) => p.mode === mode) as [
      typeof APP,
      typeof APP,
    ];
    const at = `/services/${order}`;
    this.users = this.deploys = 0;
    const request = {
      order_id: order,
      product: small.id,
      customer: {
        id: "55",
        name: "Mario Rossi",
        email: "mario@example.com",
        locale: "it",
      },
      ...(mode === "app" && { domain: "flows.example.com" }),
    };
    await this.bill("POST", "/services", request);
    const [ready] = await this.settle("service.ready");
    assert.equal(ready.service.state, "active");
    await this.bill("POST", "/services", request);
    await this.is(order, "active", small);
    const { id } = await this.host.inside(
      async () => (await all("services", { order_id: order }))[0],
    );

    const { url } = await this.bill("POST", `${at}/login-link`);
    assert.match(url, /\/login\/link\//);

    await this.change(order, id, "suspend", "suspended");
    await this.is(order, "suspended", small);
    await this.change(order, id, "reactivate", "active");
    await this.is(order, "active", small);

    await this.bill("POST", `${at}/change-plan`, { product: large.id });
    await this.settle();
    await this.is(order, "active", large);
    await this.bill("POST", `${at}/change-plan`, {
      addons: { dedicated_ips: 1 },
    });
    await this.settle();
    await this.is(order, "active", large, 1);

    await this.change(order, id, "close", "closing");
    await this.is(order, "closing", large, 1);
    await this.change(order, id, "cancel_close", "suspended");
    await this.is(order, "suspended", large, 1);
    await this.change(order, id, "close", "closing");
    mock.timers.tick(6 * DAY);
    await this.settle();
    await this.is(order, "closing", large, 1);
    mock.timers.tick(DAY);
    const [gone] = await this.settle("service.deleted");
    assert.equal(gone.service.state, "deleted");
    // The notice is written before the row, not to be lost with a run: the row follows.
    await this.insist(async () =>
      (await this.bill("GET", at)).state === "deleted" ? true : null,
    );
    await this.settle();

    await this.nothingLeft();
    const [customer] = await this.host.inside(() => all("customers"));
    assert.deepEqual([customer.user_id, customer.team_id], [null, null]);
  }

  private async nothingLeft(): Promise<void> {
    const { teams, apps, users, assignments } = this.deplo;
    assert.equal(this.users, 1, "one user was ever made");
    assert.ok(this.deploys <= 2, "once, and again for the new limits");
    // The account goes with its last team (design §6.2).
    assert.deepEqual([teams.size, apps.size, users.size], [0, 0, 0]);
    assert.ok(assignments.every((a) => a.releasedAt));
    assert.deepEqual(this.rooms(), this.empty, "all the room is back");
    this.heardOnce();
    await this.host.inside(async () => {
      assert.deepEqual(await all("service_ips"), []);
      for (const c of await all("callbacks"))
        assert.deepEqual([c.state, c.body], ["delivered", ""]);
      assert.equal((await all("customers")).length, 1);
    });
    const page = value(await this.host.call<Result<Overview>>("overview.read"));
    assert.deepEqual(page.problems, []);
    assert.deepEqual(page.counts, { active: 0, provisioning: 0, suspended: 0 });
  }
}

test("a customer from the order to the deletion, a single app and then a Managed, with a lost answer in every run", async (t) => {
  // Every answer lost is a line in the worker's log.
  t.mock.method(console, "error", () => {});
  const lost = new Set<string>();
  for (const seed of SEEDS) {
    const journey = new Journey(seed);
    try {
      await journey.open();
      await journey.buy("app", "1042");
      await journey.buy("managed", "1043");
      await journey.givenUp("1044");
      await journey.buy("app", "1045");
    } catch (e) {
      const last = journey.lost.slice(-12).join("\n  ");
      throw new Error(
        `JOURNEY_SEED=${seed}. The last answers lost:\n  ${last}`,
        { cause: e },
      );
    }
    for (const l of journey.lost) lost.add(l.split(": ")[1]);
  }
  if (SEEDS.length === 1) return;
  for (const action of [
    "users.provision",
    "teams.provision",
    "teams.quota",
    "apps.provision_template",
    "apps.configure",
    "apps.deploy",
    "domains.write",
    "ip.assign",
    "apps.suspend",
    "apps.reactivate",
    "apps.close",
    "apps.cancel_close",
    "teams.suspend",
    "teams.reactivate",
    "teams.close",
    "teams.cancel_close",
    "users.activation_link",
    "users.login_link",
    "net.fetch",
    "storage.insert",
    "storage.update",
  ])
    assert.ok(lost.has(action), `the answer of ${action} was never lost`);
});
