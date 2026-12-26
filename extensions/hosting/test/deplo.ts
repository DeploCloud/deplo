import type {
  AbuseResult,
  AppUsage,
  InstanceOutputs,
  InstanceTemplate,
  TeamQuota,
  TeamUsage,
} from "@deplocloud/sdk/manifest";
import { type Answers, DeploError } from "@deplocloud/sdk/test";
import {
  addressAt,
  freeIn,
  isInside,
  overlap,
  parseSubnet,
} from "../../../lib/infra/ip-subnet";
import type { Input } from "../src/shared/host";
import type { Locale } from "../src/shared/types";

const DAY_MS = 24 * 3600_000;
const now = () => new Date().toISOString();
const ACCEPTED = { accepted: true } as const;
const no = (message: string) => new DeploError("BAD_INPUT", message);
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

interface Suspendable {
  suspendedAt: string | null;
  suspendedReason: string | null;
  suspendedPayUrl: string | null;
  closesAt: string | null;
  pendingStops: string[];
}
const NOT_MEASURED: AppUsage = {
  cpuMillis: null,
  memoryBytes: null,
  diskBytes: null,
  trafficInBytes: null,
  trafficOutBytes: null,
  sampledAt: null,
};
const running = (): Suspendable => ({
  suspendedAt: null,
  suspendedReason: null,
  suspendedPayUrl: null,
  closesAt: null,
  pendingStops: [],
});

export interface FakeUser {
  userId: string;
  name: string;
  email: string;
  locale: Locale | null;
  activated: boolean;
  staff: boolean;
  suspended?: boolean;
}
export interface FakeTeam extends Suspendable {
  id: string;
  name: string;
  slug: string;
  ownerUserId: string;
  preset: "one_app" | "managed";
  deleteWhenEmpty: boolean;
  quota: TeamQuota | null;
}
export interface FakeApp extends Suspendable {
  id: string;
  teamId: string;
  serverId: string;
  name: string;
  slug: string;
  url: string;
  status: "running" | "stopped" | "deploying" | "busy" | "error";
  templateSlug: string;
  inputs: Record<string, string>;
  resources: { cpuMilli?: number; memoryMb?: number };
  /** Those its containers run with: a new limit waits for a deploy. */
  live?: FakeApp["resources"];
  domains: string[];
  deployment: {
    id: string;
    status: "queued" | "success" | "failed";
    createdAt: string;
    readyAt: string | null;
  } | null;
}
export interface FakeServer {
  serverId: string;
  name: string;
  size: { cpuMillis: number; memoryMb: number; diskGb: number } | null;
  /** An offline server refuses whatever has to reach it. */
  online: boolean;
  sharedUserIds: boolean;
  accepted: boolean;
}
export interface FakeAddress {
  serverId: string;
  address: string;
  kind: "shared" | "dedicated" | null;
  /** What everybody without an address of their own goes out from. */
  usual?: boolean;
  onServer?: boolean;
}
export interface FakeSubnet {
  serverId: string;
  cidr: string;
  use: "shared" | "dedicated" | "team";
  teamId: string | null;
  leftOut: string[];
}
interface Assignment {
  id: string;
  serverId: string;
  address: string;
  teamId: string;
  appId: string | null;
  billingClientRef: string | null;
  assignedAt: string;
  releasedAt: string | null;
}

type Handlers = {
  [A in keyof InstanceOutputs]?: (input: Input<A>) => InstanceOutputs[A];
};

/** A small Deplo in memory: what the hosting actions read and change, by the core's own rules. */
export class Deplo {
  readonly users = new Map<string, FakeUser>();
  readonly teams = new Map<string, FakeTeam>();
  readonly apps = new Map<string, FakeApp>();
  readonly assignments: Assignment[] = [];
  readonly emails: { to: string; subject: string; text: string }[] = [];
  readonly destinations = new Map<
    string,
    InstanceOutputs["destinations.approve"][number]
  >();
  /** Whether who clicks is an instance admin, whom only a private destination asks for. */
  instanceAdmin = false;
  /** The origins whose address is on a private network. */
  readonly privateOrigins = new Set<string>();
  /** Who Deplo itself sent an activation link to. */
  readonly activationEmails: string[] = [];
  /** What usage.read says of a team or of an App, by its id; none, or a null, is not measured. */
  readonly usage = new Map<string, NonNullable<TeamUsage["usage"]>>();
  readonly appUsage = new Map<string, AppUsage>();
  readonly backupBytes = new Map<string, number>();
  servers: FakeServer[] = ["srv_1", "srv_2"].map((serverId, i) => ({
    serverId,
    name: `server-${i + 1}`,
    size: { cpuMillis: 8000, memoryMb: 16384, diskGb: 200 },
    online: true,
    sharedUserIds: false,
    accepted: false,
  }));
  pool: FakeAddress[] = [
    {
      serverId: "srv_1",
      address: "203.0.113.10",
      kind: "shared",
      usual: true,
    },
    { serverId: "srv_1", address: "203.0.113.11", kind: "dedicated" },
    { serverId: "srv_1", address: "203.0.113.12", kind: "dedicated" },
    {
      serverId: "srv_2",
      address: "198.51.100.10",
      kind: "shared",
      usual: true,
    },
    { serverId: "srv_2", address: "198.51.100.11", kind: "dedicated" },
    { serverId: "srv_2", address: "198.51.100.12", kind: null },
  ];
  subnets: FakeSubnet[] = [];
  templates: InstanceTemplate[] = [
    {
      slug: "n8n",
      name: "n8n",
      variants: [
        { slug: "small", name: "Small", publishesPorts: false, inputs: [] },
        {
          slug: "queue",
          name: "With a queue",
          publishesPorts: false,
          inputs: [
            { env: "QUEUE_NAME", label: "Queue", help: "", secret: false },
          ],
        },
      ],
    },
    {
      slug: "minecraft",
      name: "Minecraft",
      variants: [
        { slug: "java", name: "Java", publishesPorts: true, inputs: [] },
      ],
    },
    {
      slug: "assistant",
      name: "Assistant",
      variants: [
        {
          slug: "cloud",
          name: "Cloud",
          publishesPorts: false,
          inputs: [
            { env: "API_KEY", label: "API key", help: "", secret: true },
          ],
        },
      ],
    },
  ];
  /** The servers a change of the log days does not reach at once. */
  notApplied: string[] = [];
  settings = {
    graceDays: 7,
    connectionLogDays: 30,
    accessLogDays: 90,
    cpuOvercommit: 1,
    panelUrl: "https://panel.example.com",
    brandSet: true,
    appsZoneSet: true,
    emailSet: true,
  };
  abuse: AbuseResult = {
    matches: [],
    searched: 1,
    unreachable: [],
    incomplete: [],
    lost: [],
    trimmed: [],
    unseen: [],
    addedLater: [],
    truncated: false,
  };
  private last = 0;
  private id = (prefix: string) => `${prefix}_${++this.last}`;

  addUser(user: Partial<FakeUser> & { email: string }): FakeUser {
    const added = {
      userId: this.id("usr"),
      name: user.email,
      locale: null,
      activated: false,
      staff: false,
      ...user,
    };
    this.users.set(added.userId, added);
    return added;
  }

  /** Ends the App's deploy or move, as the agent would minutes later. */
  finish(appId: string, status: "running" | "error" = "running"): void {
    const app = this.app(appId);
    app.status = status;
    if (app.deployment)
      app.deployment = {
        ...app.deployment,
        status: status === "running" ? "success" : "failed",
        readyAt: status === "running" ? now() : null,
      };
  }

  /** The lifecycle sweep: deletes what is past its closing date. */
  sweep(): void {
    const due = (s: Suspendable) => s.closesAt !== null && s.closesAt <= now();
    for (const a of [...this.apps.values()]) if (due(a)) this.deleteApp(a.id);
    for (const t of [...this.teams.values()]) if (due(t)) this.deleteTeam(t.id);
  }

  deleteApp(appId: string): void {
    const { teamId } = this.app(appId);
    this.apps.delete(appId);
    this.free((a) => a.appId === appId);
    if (this.teams.get(teamId)?.deleteWhenEmpty && !this.appsOf(teamId).length)
      this.deleteTeam(teamId);
  }

  deleteTeam(teamId: string): void {
    const { ownerUserId } = this.team(teamId);
    for (const a of this.appsOf(teamId)) this.apps.delete(a.id);
    this.teams.delete(teamId);
    this.free((a) => a.teamId === teamId);
    const owns = [...this.teams.values()].some(
      (t) => t.ownerUserId === ownerUserId,
    );
    if (!owns && !this.users.get(ownerUserId)?.staff)
      this.users.delete(ownerUserId);
  }

  /** Staff take the server off Deplo, and its addresses go with it. */
  removeServer(serverId: string): void {
    this.servers = this.servers.filter((s) => s.serverId !== serverId);
    this.pool = this.pool.filter((p) => p.serverId !== serverId);
    this.free((a) => a.serverId === serverId);
  }

  /** After a Deplo move each server has another id, in all that Deplo itself keeps. */
  renameServer(from: string, to: string): void {
    for (const row of [
      ...this.servers,
      ...this.pool,
      ...this.assignments,
      ...this.apps.values(),
    ])
      if (row.serverId === from) row.serverId = to;
  }

  appsOf = (teamId: string) =>
    [...this.apps.values()].filter((a) => a.teamId === teamId);
  /** Who holds an address now. */
  holder = (serverId: string, address: string) =>
    this.assignments.find(
      (a) => a.serverId === serverId && a.address === address && !a.releasedAt,
    );

  private subnetOf = (serverId: string, address: string) =>
    this.subnets.find(
      (s) => s.serverId === serverId && isInside(parseSubnet(s.cidr)!, address),
    );
  private heldIn = (serverId: string, cidr: string) =>
    this.assignments.some(
      (a) =>
        a.serverId === serverId &&
        !a.releasedAt &&
        isInside(parseSubnet(cidr)!, a.address),
    );

  /** What is known of a server one by one, then the free ones of its dedicated subnets. */
  private addresses(serverId: string): FakeAddress[] {
    const known: FakeAddress[] = this.pool
      .filter((p) => p.serverId === serverId)
      .map((p) => {
        const subnet = this.subnetOf(serverId, p.address);
        if (!subnet || p.kind) return p;
        const out = subnet.leftOut.includes(p.address) || p.usual;
        const kind = subnet.use === "team" || out ? null : subnet.use;
        return { ...p, kind: subnet.use === "shared" ? "shared" : kind };
      });
    const add = (address: string, more: Partial<FakeAddress>) =>
      known.some((k) => k.address === address) ||
      known.push({ serverId, address, kind: null, onServer: false, ...more });
    for (const a of this.assignments)
      if (a.serverId === serverId && !a.releasedAt) add(a.address, {});
    for (const s of this.subnets.filter((s) => s.serverId === serverId)) {
      for (const address of s.leftOut) add(address, {});
      if (s.use !== "dedicated") continue;
      const taken = new Set(known.map((k) => k.address));
      for (const address of freeIn(parseSubnet(s.cidr)!, taken, 256))
        add(address, { kind: "dedicated" });
    }
    return known;
  }

  private free(whose: (a: Assignment) => boolean) {
    for (const a of this.assignments)
      if (!a.releasedAt && whose(a)) a.releasedAt = now();
  }
  private found<T>(row: T | undefined, what: string): T {
    if (row === undefined)
      throw new DeploError("NOT_FOUND", `No such ${what}.`);
    return row;
  }
  private user = (id: string) => this.found(this.users.get(id), "user");
  private team = (id: string) => this.found(this.teams.get(id), "team");
  private app = (id: string) => this.found(this.apps.get(id), "app");
  private customer(id: string) {
    const user = this.user(id);
    if (user.staff) throw no("The account belongs to staff.");
    return user;
  }
  private byEmail = (email: string) =>
    [...this.users.values()].find(
      (u) => u.email.toLowerCase() === email.toLowerCase(),
    );
  private reach(serverId: string) {
    const s = this.found(
      this.servers.find((x) => x.serverId === serverId),
      "server",
    );
    if (!s.online)
      throw new DeploError("UNAVAILABLE", `${s.name} does not answer.`);
    return s;
  }
  private serversOf = (teamId: string) => [
    ...new Set(this.appsOf(teamId).map((a) => a.serverId)),
  ];

  /** What is suspended, or in a suspended team, is read-only. */
  private writable(what: FakeApp | FakeTeam) {
    const team = "teamId" in what ? this.team(what.teamId) : what;
    if (what.suspendedAt || team.suspendedAt) throw no("It is suspended.");
  }

  private suspend(
    s: Suspendable,
    input: { reason?: string; payUrl?: string | null },
  ) {
    if (s.suspendedAt) {
      if (input.payUrl !== undefined) s.suspendedPayUrl = input.payUrl;
      return ACCEPTED;
    }
    s.suspendedAt = now();
    s.suspendedReason = input.reason ?? null;
    s.suspendedPayUrl = input.payUrl ?? null;
    return ACCEPTED;
  }
  private reactivate(s: Suspendable) {
    if (s.closesAt) throw no("Cancel the closure first.");
    s.suspendedAt = s.suspendedReason = s.suspendedPayUrl = null;
    return ACCEPTED;
  }
  private close(
    s: Suspendable,
    input: { reason?: string; graceDays?: number },
  ) {
    this.suspend(s, input);
    const days = input.graceDays ?? this.settings.graceDays;
    s.closesAt ??= new Date(Date.now() + days * DAY_MS).toISOString();
    return { ...ACCEPTED, closesAt: s.closesAt };
  }

  private readonly instance: Handlers = {
    "users.provision": ({ email, name, locale }) => {
      if (name.includes("://")) throw no("The name has a web address.");
      if (this.byEmail(email))
        throw new DeploError("CONFLICT", "The email is taken.");
      return { userId: this.addUser({ email, name, locale }).userId };
    },
    "users.read": ({ userId, email }) =>
      (userId ? this.users.get(userId) : this.byEmail(email ?? "")) ?? null,
    "users.update": ({ userId, ...set }) => {
      const user = this.customer(userId);
      if (set.name?.includes("://") && !user.activated)
        throw no("The name has a web address.");
      if (set.email && user.activated) throw no("The user is activated.");
      const owner = set.email && this.byEmail(set.email);
      if (owner && owner !== user)
        throw new DeploError("CONFLICT", "The email is taken.");
      Object.assign(user, set);
      return null;
    },
    "users.activation_link": ({ userId, send }) => {
      const user = this.customer(userId);
      if (user.activated) throw no("The user is activated.");
      const expiresAt = new Date(Date.now() + 7 * DAY_MS).toISOString();
      if (send) {
        this.activationEmails.push(user.email);
        return { sent: true, expiresAt };
      }
      return {
        url: `https://panel.example.com/activate/${this.id("t")}`,
        expiresAt,
      };
    },
    "users.login_link": ({ userId, teamId, appId }) => {
      const team = appId ? this.app(appId).teamId : teamId;
      if (this.user(userId).suspended)
        throw new DeploError("FORBIDDEN", "The account is suspended.");
      this.customer(userId);
      if (team && this.team(team).ownerUserId !== userId)
        throw no("They are not in that team.");
      return {
        url: `https://panel.example.com/login/link/${this.id("t")}`,
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      };
    },
    "users.export": ({ userId }) => {
      const { name, email, locale } = this.user(userId);
      const teams = [...this.teams.values()].filter(
        (t) => t.ownerUserId === userId,
      );
      return {
        account: {
          userId,
          name,
          username: slugOf(name),
          email,
          locale,
          createdAt: now(),
        },
        teams: teams.map((t) => ({
          teamId: t.id,
          name: t.name,
          role: "owner" as const,
        })),
        activity: [],
        addresses: [],
        cursor: null,
      };
    },
    "teams.provision": ({ name, ownerUserId, preset, deleteWhenEmpty }) => {
      this.user(ownerUserId);
      const id = this.id("team");
      const slug = `${slugOf(name)}-${id}`;
      this.teams.set(id, {
        id,
        name,
        slug,
        ownerUserId,
        preset,
        deleteWhenEmpty,
        quota: null,
        ...running(),
      });
      return { teamId: id, slug };
    },
    "teams.rename": ({ teamId, name }) => {
      this.team(teamId).name = name;
      return null;
    },
    "teams.suspend": (i) => this.suspend(this.team(i.teamId), i),
    "teams.reactivate": ({ teamId }) => this.reactivate(this.team(teamId)),
    "teams.close": (i) => this.close(this.team(i.teamId), i),
    "teams.cancel_close": ({ teamId }) => {
      this.team(teamId).closesAt = null;
      return ACCEPTED;
    },
    "teams.quota": ({ teamId, quota }) => {
      const team = this.team(teamId);
      const full = quota && {
        cpuMillis: null,
        memoryMb: null,
        pids: null,
        diskGb: null,
        bandwidthMbit: null,
        maxApps: null,
        maxDatabases: null,
        backupGb: null,
        upgradeUrl: null,
        ...quota,
      };
      // A server that is already oversold still takes a smaller plan.
      const grows = (["cpuMillis", "memoryMb", "diskGb"] as const).some(
        (f) => (full?.[f] ?? 0) > (team.quota?.[f] ?? 0),
      );
      if (full && grows)
        for (const id of this.serversOf(teamId)) {
          const room = this.room(id, teamId);
          if (
            room &&
            (room.memoryMb < (full.memoryMb ?? 0) ||
              room.diskGb < (full.diskGb ?? 0))
          )
            throw no("The server has no room.");
        }
      return (team.quota = full);
    },
    "apps.provision_template": (i) => {
      const team = this.team(i.teamId);
      this.writable(team);
      const template = this.found(
        this.templates.find((t) => t.slug === i.templateSlug),
        "template",
      );
      const variant = this.found(
        i.variantSlug
          ? template.variants.find((v) => v.slug === i.variantSlug)
          : template.variants[0],
        "variant",
      );
      const inputs = i.inputs ?? {};
      const missing = variant.inputs.find((x) => !inputs[x.env]);
      if (missing)
        throw new DeploError("BAD_INPUT", `${missing.env} is missing.`);
      const { serverId } = this.reach(i.serverId ?? this.servers[0].serverId);
      if (
        variant.publishesPorts &&
        !this.assignments.some(
          (a) =>
            a.teamId === team.id &&
            a.serverId === serverId &&
            !a.appId &&
            !a.releasedAt,
        )
      )
        throw new DeploError("FORBIDDEN", "Ports need an address of the team.");
      const id = this.id("app");
      const name = i.name ?? template.name;
      const app: FakeApp = {
        id,
        teamId: team.id,
        serverId,
        name,
        slug: `${slugOf(name)}-${id}`,
        url: `https://${slugOf(name)}-${id}.apps.example.com`,
        status: "stopped",
        templateSlug: template.slug,
        inputs,
        resources: {},
        domains: [],
        deployment: null,
        ...running(),
      };
      this.apps.set(id, app);
      return this.appRead(app);
    },
    "apps.suspend": (i) => {
      const app = this.app(i.appId);
      if (!app.suspendedAt) app.status = "stopped";
      return this.suspend(app, i);
    },
    "apps.reactivate": ({ appId }) => {
      const app = this.app(appId);
      const done = this.reactivate(app);
      app.status = "running";
      return done;
    },
    // The team closes with its last App, and stays stopped when that closure is cancelled.
    "apps.close": (i) => {
      const app = this.app(i.appId);
      app.status = "stopped";
      const done = this.close(app, i);
      const team = this.team(app.teamId);
      const dates = this.appsOf(team.id).map((a) => a.closesAt);
      if (team.deleteWhenEmpty && dates.every((d) => d)) {
        this.suspend(team, i);
        team.closesAt ??= dates.sort().at(-1)!;
      }
      return done;
    },
    "apps.cancel_close": ({ appId }) => {
      const app = this.app(appId);
      if (app.closesAt) this.team(app.teamId).closesAt = null;
      app.closesAt = null;
      return ACCEPTED;
    },
    "apps.move_server": ({ appId, serverId }) => {
      const app = this.app(appId);
      this.writable(app);
      if (app.serverId === serverId)
        throw no("The app is on that server already.");
      this.reach(app.serverId);
      this.reach(serverId);
      Object.assign(app, { serverId, status: "deploying" });
      return ACCEPTED;
    },
    // What was added stays known while the server is off; what it has now does not.
    "ip.pool.read": ({ serverId }) => {
      const { online } = this.found(
        this.servers.find((s) => s.serverId === serverId),
        "server",
      );
      return this.addresses(serverId).map((p) => {
        const held = this.holder(serverId, p.address);
        return {
          address: p.address,
          family: p.address.includes(":")
            ? ("ipv6" as const)
            : ("ipv4" as const),
          kind: held ? ("dedicated" as const) : p.kind,
          onServer: online && (!!held || (p.onServer ?? true)),
          usual: online && (p.usual ?? false),
          subnet: this.subnetOf(serverId, p.address)?.cidr ?? null,
          holder: held
            ? {
                assignmentId: held.id,
                teamId: held.teamId,
                teamName: this.teams.get(held.teamId)?.name ?? "",
                appId: held.appId,
                appName: held.appId
                  ? (this.apps.get(held.appId)?.name ?? null)
                  : null,
                assignedAt: held.assignedAt,
              }
            : null,
        };
      });
    },
    "ip.pool.set": ({ serverId, address, kind }) => {
      if (this.holder(serverId, address))
        throw no("Somebody holds the address.");
      const subnet = this.subnetOf(serverId, address);
      const row = this.pool.find(
        (p) => p.serverId === serverId && p.address === address,
      );
      if (subnet) {
        subnet.leftOut = subnet.leftOut.filter((a) => a !== address);
        if (kind === null) subnet.leftOut.push(address);
      } else this.found(row, "address");
      if (row) row.kind = kind;
      return null;
    },
    "ip.subnets.read": ({ serverId }) =>
      this.subnets
        .filter((s) => s.serverId === serverId)
        .map((s) => {
          const block = parseSubnet(s.cidr)!;
          const held = this.assignments.filter(
            (a) =>
              a.serverId === serverId &&
              !a.releasedAt &&
              isInside(block, a.address),
          );
          const usual = this.pool
            .filter((p) => p.usual && isInside(block, p.address))
            .map((p) => p.address);
          const never = [...s.leftOut, ...usual];
          return {
            cidr: s.cidr,
            family: block.family,
            use: s.use,
            team: s.teamId
              ? { id: s.teamId, name: this.teams.get(s.teamId)?.name ?? "" }
              : null,
            leftOut: s.leftOut,
            size:
              block.size > BigInt(2 ** 32)
                ? null
                : Number(block.size) - never.length,
            held: held.length,
            nextFree:
              s.use === "shared"
                ? null
                : (freeIn(
                    block,
                    new Set([...never, ...held.map((h) => h.address)]),
                    1,
                  )[0] ?? null),
          };
        }),
    "ip.subnets.set": ({ serverId, cidr, use, teamId = null }) => {
      this.found(
        this.servers.find((s) => s.serverId === serverId),
        "server",
      );
      const block = parseSubnet(cidr);
      if (!block) throw no("Not a subnet.");
      const now = this.subnets.find(
        (s) => s.serverId === serverId && s.cidr === block.cidr,
      );
      if (
        this.subnets.some(
          (s) => s !== now && overlap(parseSubnet(s.cidr)!, block),
        )
      )
        throw no("It overlaps another one.");
      if (now) {
        if (this.heldIn(serverId, block.cidr))
          throw no("Somebody holds an address of it.");
        Object.assign(now, { use, teamId });
      } else
        this.subnets.push({
          serverId,
          cidr: block.cidr,
          use,
          teamId,
          leftOut: Number(block.size) > 2 ? [addressAt(block, BigInt(0))] : [],
        });
      return null;
    },
    "ip.subnets.remove": ({ serverId, cidr }) => {
      if (this.heldIn(serverId, cidr))
        throw no("Somebody holds an address of it.");
      this.subnets = this.subnets.filter(
        (s) => s.serverId !== serverId || s.cidr !== cidr,
      );
      return null;
    },
    "ip.assign": (i) => {
      this.reach(i.serverId);
      const team = this.team(i.teamId);
      const row = this.found(
        this.addresses(i.serverId).find((p) => p.address === i.address),
        "address",
      );
      if (row.kind !== "dedicated" || this.holder(i.serverId, i.address))
        throw no("The address is not free.");
      if (i.appId) {
        const app = this.apps.get(i.appId);
        if (app?.teamId !== team.id || app.serverId !== i.serverId)
          throw no("The app is elsewhere.");
      }
      const id = this.id("ipa");
      this.assignments.push({
        id,
        serverId: i.serverId,
        address: i.address,
        teamId: i.teamId,
        appId: i.appId ?? null,
        billingClientRef: i.billingClientRef ?? null,
        assignedAt: now(),
        releasedAt: null,
      });
      return { ...ACCEPTED, assignmentId: id };
    },
    "ip.release": ({ assignmentId }) => {
      const row = this.assignments.find((a) => a.id === assignmentId);
      if (!row || row.releasedAt) throw no("Nobody holds that address.");
      this.reach(row.serverId);
      row.releasedAt = now();
      return ACCEPTED;
    },
    "ip.history": ({ serverId, address }) =>
      this.assignments
        .filter(
          (a) =>
            (!serverId || a.serverId === serverId) &&
            (!address || a.address === address),
        )
        .map((a) => ({
          ...a,
          teamName: this.teams.get(a.teamId)?.name ?? "",
          appName: a.appId ? (this.apps.get(a.appId)?.name ?? null) : null,
          assignedBy: "hosting",
          releasedBy: a.releasedAt ? "hosting" : null,
        }))
        .reverse(),
    "instance.teams.read": ({ teamId, limit = 50, offset = 0 }) =>
      (teamId ? [this.team(teamId)] : [...this.teams.values()])
        .slice(offset, offset + limit)
        .map(({ preset, ...t }) => ({
          ...t,
          memberCount: 1,
          appCount: this.appsOf(t.id).length,
          databaseCount: 0,
          ceiling: preset === "managed" ? ["view", "create_apps"] : ["view"],
          smtpOpen: false,
          ...(teamId ? { apps: this.appsOf(t.id) } : {}),
        })),
    "servers.capacity": () =>
      this.servers.map(
        ({ serverId, name, sharedUserIds, accepted, online }) => ({
          serverId,
          name,
          room: this.room(serverId),
          sharedUserIds,
          accepted,
          online,
        }),
      ),
    "usage.read": ({ teamId, appId, month }) => {
      const team = this.team(teamId);
      const usage = this.usage.get(teamId) ?? null;
      const last = month === "previous";
      if (appId && this.app(appId).teamId !== teamId)
        throw new DeploError("NOT_FOUND", "No such app.");
      // The previous month keeps only the traffic.
      const kept = last
        ? {
            cpuMillis: null,
            memoryBytes: null,
            diskBytes: null,
            sampledAt: null,
          }
        : {};
      return {
        quota: team.quota,
        usage: usage && { ...usage, ...kept },
        backupBytes: last ? null : (this.backupBytes.get(teamId) ?? 0),
        appCount: this.appsOf(teamId).length,
        databaseCount: 0,
        ...(appId && {
          app: { ...(this.appUsage.get(appId) ?? NOT_MEASURED), ...kept },
        }),
      };
    },
    "templates.read": ({ templateSlug }) =>
      this.templates.filter((t) => !templateSlug || t.slug === templateSlug),
    "abuse.search": () => this.abuse,
    "email.send": (i) => {
      if (!this.byEmail(i.to))
        throw new DeploError("BAD_INPUT", "Nobody here has that address.");
      this.emails.push(i);
      return null;
    },
    "destinations.approve": (i) => {
      if (i.op === "approve") {
        const asPrivate = i.allowPrivate ?? false;
        if (this.destinations.get(i.origin)?.private !== asPrivate) {
          if (asPrivate && !this.instanceAdmin)
            throw new DeploError("FORBIDDEN", "Only an instance admin.");
          if (!asPrivate && this.privateOrigins.has(i.origin))
            throw new DeploError("BAD_INPUT", "The address is private.");
          this.destinations.set(i.origin, {
            origin: i.origin,
            private: asPrivate,
            approvedAt: now(),
          });
        }
      }
      if (i.op === "remove") this.destinations.delete(i.origin);
      return [...this.destinations.values()];
    },
    "hosting.settings.write": ({ op, ...set }) =>
      op === "read"
        ? { ...this.settings, notApplied: [] }
        : {
            ...(this.settings = { ...this.settings, ...set }),
            notApplied: this.notApplied,
          },
    "servers.accept": ({ serverId, accepted }) => {
      this.reach(serverId).accepted = accepted;
      return null;
    },
  };

  /** Room left to sell: a team takes its whole quota on every server it uses. */
  private room(serverId: string, exceptTeamId?: string) {
    const size = this.servers.find((s) => s.serverId === serverId)?.size;
    if (!size) return null;
    const room = { ...size };
    for (const t of this.teams.values()) {
      const holds = this.assignments.some(
        (a) =>
          a.teamId === t.id &&
          a.serverId === serverId &&
          !a.appId &&
          !a.releasedAt,
      );
      const runs = this.serversOf(t.id).includes(serverId);
      if (t.id === exceptTeamId || !(runs || holds)) continue;
      room.cpuMillis -= t.quota?.cpuMillis ?? 0;
      room.memoryMb -= t.quota?.memoryMb ?? 0;
      room.diskGb -= t.quota?.diskGb ?? 0;
    }
    return room;
  }

  private appRead = (a: FakeApp) => ({
    id: a.id,
    teamId: a.teamId,
    slug: a.slug,
    name: a.name,
    status: a.status,
    url: a.url,
    projectId: null,
    environmentId: null,
    folderId: null,
    updatedAt: now(),
  });

  readonly answers: Answers = {
    ...this.instance,
    "apps.read": ({ appId }: Input<"apps.read">) => {
      const app = this.app(appId);
      return { ...this.appRead(app), latestDeployment: app.deployment };
    },
    "apps.configure": ({ appId, resources }: Input<"apps.configure">) => {
      this.writable(this.app(appId));
      Object.assign(this.app(appId).resources, resources);
      return null;
    },
    "apps.deploy": ({ appId }: Input<"apps.deploy">) => {
      const app = this.app(appId);
      this.writable(app);
      this.reach(app.serverId);
      const id = this.id("dep");
      app.status = "deploying";
      app.live = { ...app.resources };
      app.deployment = {
        id,
        status: "queued",
        createdAt: now(),
        readyAt: null,
      };
      return { accepted: true, deploymentId: id };
    },
    "domains.write": (i: Input<"domains.write">) => {
      if (i.op !== "add") return null;
      const app = this.app(i.appId);
      if ([...this.apps.values()].some((a) => a.domains.includes(i.name)))
        throw no("The domain is taken.");
      // Without a port it answers where the domain the App already has does.
      if (i.port === undefined && !app.url && !app.domains.length)
        throw no("The port is missing.");
      app.domains.push(i.name);
      return {
        id: this.id("dom"),
        teamId: app.teamId,
        appId: app.id,
        name: i.name,
        status: "pending",
        primary: false,
        https: true,
        redirectTo: null,
        pathPrefix: null,
        createdAt: now(),
      };
    },
    "net.fetch": { status: 200, headers: {}, body: "", truncated: false },
  };
}
