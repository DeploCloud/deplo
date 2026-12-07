import "server-only";

import { getCurrentUser } from "../../auth/current-user";
import { encryptSecret, randomToken } from "../../crypto";
import { getDb } from "../../db/client";
import journal from "../../db/migrations/meta/_journal.json";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import * as moveClient from "../../deplo-move/client";
import {
  MOVE_CODE_PREFIX,
  MOVE_PROTOCOL,
  type MoveHello,
  type MoveServerSummary,
  type TargetMoveState,
} from "../../deplo-move/protocol";
import { databaseClashes } from "../../deplo-move/database-clash";
import { schemaTag } from "../../deplo-move/schema-tag";
import {
  deploHostSelfAddresses,
  isDeploHostServer,
  isThisMachineAddress,
} from "../../deploy/domains";
import { canonicalHost } from "../../host-address";
import { nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { instanceFingerprint } from "../../migration/deplo/instance";
import { publicBaseUrl } from "../../public-url";
import type { Server } from "../../types/server";
import { canHostWorkloads, listAllServers } from "../servers/roster";
import { NO_PANEL_ADDRESS } from "./runner";
import { openTargetMove } from "./target-status";

// One of this Deplo's own servers, as a place an old server can land.
export interface MoveTargetServer {
  id: string;
  name: string;
  address: string;
  isThisMachine: boolean;
  canHostWorkloads: boolean;
}

export interface MovePreviewServer {
  id: string;
  name: string;
  address: string;
  role: MoveServerSummary["role"];
  isPanelHost: boolean;
  enrolled: boolean;
  reachable: boolean;
  agentVersion: string | null;
  apps: number;
  databases: number;
  // Each database's address on that server: two from different old servers cannot share one server here.
  databaseHosts: { id: string; name: string; host: string }[];
  // Where it lands here unless the map says otherwise; null for a migration source, which is never copied.
  target: string | null;
  // The servers here it may land on. Empty: it is not copied.
  choices: string[];
  // What keeps the move from starting because of this server, in one sentence.
  problem: string | null;
}

export interface TargetMovePreview {
  id: string;
  peerUrl: string;
  version: string;
  counts: MoveHello["counts"];
  servers: MovePreviewServer[];
  targets: MoveTargetServer[];
  // startMove refuses while any remains.
  problems: string[];
  warnings: string[];
  canStart: boolean;
}

const ALREADY_UNDER_WAY =
  "A move into this Deplo is already under way: open it to retry or cancel it.";
export const DOMAINS_WARNING =
  "Point each app's domain at its new server when you switch: until then the old Deplo keeps serving it.";

// https only: the copy carries every secret. Instance-admin only, so a private address is allowed.
function moveBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Enter the old Deplo's address.");
  if (/^http:\/\//i.test(trimmed))
    throw new Error(
      "Use the old Deplo's https address: a move carries every secret, so it never runs over plain http.",
    );
  let u: URL;
  try {
    u = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
  } catch {
    throw new Error("That is not a web address.");
  }
  if (u.protocol !== "https:")
    throw new Error("Use the old Deplo's https address.");
  if (u.username || u.password)
    throw new Error(
      "Enter the old Deplo's address without a name or password in it.",
    );
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

// A move only goes into a fresh install. Servers of its own are fine: the new machine is always one.
export async function emptinessProblem(): Promise<string | null> {
  const db = getDb();
  const [apps, databases, teams, users] = await Promise.all([
    db.$count(appsTable),
    db.$count(databasesTable),
    db.$count(teamsTable),
    db.$count(usersTable),
  ]);
  if (apps > 0 || databases > 0)
    return "Needs an empty Deplo, and this one already has apps or databases. Bring only some teams instead.";
  if (teams > 1 || users > 1)
    return "Needs an empty Deplo, and this one already has other teams or people. Bring only some teams instead.";
  return null;
}

export async function targetMoveReadiness(): Promise<{
  ready: boolean;
  reason: string | null;
}> {
  await requireInstanceAdmin();
  const open = await openTargetMove();
  const reason =
    open && open.state !== "connected"
      ? ALREADY_UNDER_WAY
      : await emptinessProblem();
  return { ready: reason === null, reason };
}

function olderSide(hello: MoveHello): "old" | "this" {
  if (hello.protocol !== MOVE_PROTOCOL)
    return hello.protocol < MOVE_PROTOCOL ? "old" : "this";
  return journal.entries.some((e) => e.tag === hello.schema) ? "old" : "this";
}

function hostOf(url: string | null): string | null {
  try {
    return url ? new URL(url).hostname : null;
  } catch {
    return null;
  }
}

// Passkeys and webhook addresses are bound to the panel's address, not to the data.
function addressWarning(oldPanelUrl: string | null): string[] {
  const was = hostOf(oldPanelUrl);
  const now = hostOf(publicBaseUrl());
  return was && now && was !== now
    ? [
        `Passkeys and webhook addresses only keep working if ${was} points at this Deplo after the move.`,
      ]
    : [];
}

export function holdsWorkloads(s: MoveServerSummary): boolean {
  return s.apps > 0 || s.databases > 0;
}

function addressesOf(s: { ip?: string; host?: string }): string[] {
  return [canonicalHost(s.ip), canonicalHost(s.host)].filter(
    (a): a is string => !!a,
  );
}

// A server here that is also one of the old Deplo's would run both copies on one machine.
function landingServers(hello: MoveHello, here: Server[]): Server[] {
  const old = new Set(
    hello.servers.flatMap((s) =>
      addressesOf({ ip: s.address, host: s.address }),
    ),
  );
  return here.filter((h) => !addressesOf(h).some((a) => old.has(a)));
}

// Any of them may hold apps, databases or disk backups, so each lands somewhere fit; a migration source never does.
function choicesFor(s: MoveServerSummary, here: Server[]): string[] {
  const fits =
    s.role === "import"
      ? []
      : s.role === "workloads"
        ? here.filter(canHostWorkloads)
        : s.role === "build"
          ? here.filter((h) => !h.importOnly && !h.storageOnly)
          : here.filter((h) => !h.importOnly);
  return fits.map((h) => h.id);
}

export const NOWHERE: Record<MoveServerSummary["role"], string> = {
  workloads: "run apps",
  build: "build apps",
  storage: "keep backups",
  import: "",
};

function defaultTarget(choices: string[], here: Server[]): string | null {
  const thisMachine = here.find(
    (h) => choices.includes(h.id) && isDeploHostServer(h),
  );
  return thisMachine?.id ?? choices[0] ?? null;
}

export interface Inspection {
  hello: MoveHello;
  servers: MovePreviewServer[];
  targets: MoveTargetServer[];
  // Each server's own; a database clash depends on the map, so it is added for the map at hand.
  problems: string[];
  warnings: string[];
}

export function clashesFor(
  found: Inspection,
  targetOf: (oldServerId: string) => string | null | undefined,
): string[] {
  const names = new Map(found.targets.map((t) => [t.id, t.name] as const));
  return databaseClashes(
    found.servers,
    targetOf,
    (id) => names.get(id) ?? "one server here",
  );
}

export async function inspect(
  c: moveClient.MoveCredential,
): Promise<Inspection> {
  const hello = await moveClient.hello(c);
  if (hello.instance === instanceFingerprint())
    throw new Error(
      "That address is this Deplo: enter the address of the Deplo you are moving from.",
    );
  if (hello.protocol !== MOVE_PROTOCOL || hello.schema !== schemaTag())
    throw new Error(
      olderSide(hello) === "old"
        ? `The old Deplo runs an older version (${hello.version}): update it, then connect again.`
        : `This Deplo is older than the old one (${hello.version}): update this Deplo, then connect again.`,
    );
  const self = deploHostSelfAddresses();
  const here = landingServers(hello, await listAllServers());
  const servers = hello.servers.map((s): MovePreviewServer => {
    const choices = choicesFor(s, here);
    let problem: string | null = null;
    if (isThisMachineAddress(s.address, self))
      problem = `${s.name} is this machine: install the new Deplo on a machine the old one does not use.`;
    else if (choices.length === 0 && s.role !== "import")
      problem = `No server here can ${NOWHERE[s.role]} in place of ${s.name}: add one under Servers, then check again.`;
    return {
      id: s.id,
      name: s.name,
      address: s.address,
      role: s.role,
      isPanelHost: s.isPanelHost,
      enrolled: s.enrolled,
      reachable: s.reachable,
      agentVersion: s.agentVersion,
      apps: s.apps,
      databases: s.databases,
      databaseHosts: (s.databaseHosts ?? []).map((d) => ({
        id: d.id,
        name: d.name,
        host: d.host,
      })),
      target: defaultTarget(choices, here),
      choices,
      problem,
    };
  });
  const unreachable = servers.filter(
    (s) => !s.problem && !s.reachable && s.enrolled && holdsWorkloads(s),
  );
  return {
    hello,
    servers,
    targets: here.map((h) => ({
      id: h.id,
      name: h.name,
      address: h.ip || h.host,
      isThisMachine: isDeploHostServer(h),
      canHostWorkloads: canHostWorkloads(h),
    })),
    problems: servers.flatMap((s) => (s.problem ? [s.problem] : [])),
    warnings: [
      ...(hello.counts.apps > 0 ? [DOMAINS_WARNING] : []),
      ...addressWarning(hello.panelUrl),
      ...unreachable.map(
        (s) =>
          `The old Deplo cannot reach ${s.name} right now, so its data cannot be copied until it is back.`,
      ),
    ],
  };
}

export async function starterName(): Promise<string> {
  const user = await getCurrentUser();
  return user?.name || user?.username || "An instance admin";
}

export async function connectMove(input: {
  url: string;
  code: string;
}): Promise<TargetMovePreview> {
  await requireInstanceAdmin();
  const baseUrl = moveBaseUrl(input.url);
  const code = input.code.trim();
  if (!code.startsWith(MOVE_CODE_PREFIX))
    throw new Error(
      "That is not a move code: create one on the old Deplo under Settings, Migrations, Move this Deplo.",
    );
  if (!publicBaseUrl()) throw new Error(NO_PANEL_ADDRESS);
  const open = await openTargetMove();
  if (open && open.state !== "connected") throw new Error(ALREADY_UNDER_WAY);
  const empty = await emptinessProblem();
  if (empty) throw new Error(empty);

  const found = await inspect({ baseUrl, code });
  const now = nowIso();
  const id = open?.id ?? `dmv_${randomToken(24)}`;
  const values = {
    state: "connected" satisfies TargetMoveState,
    codeEnc: encryptSecret(code),
    peerUrl: baseUrl,
    peerInstance: found.hello.instance,
    startedBy: await starterName(),
    error: "",
    updatedAt: now,
  };
  await getDb()
    .insert(deploMoves)
    .values({ id, side: "target", createdAt: now, ...values })
    .onConflictDoUpdate({ target: deploMoves.id, set: values });
  const problems = [
    ...found.problems,
    ...clashesFor(
      found,
      (from) => found.servers.find((s) => s.id === from)?.target,
    ),
  ];
  return {
    id,
    peerUrl: baseUrl,
    version: found.hello.version,
    counts: found.hello.counts,
    servers: found.servers,
    targets: found.targets,
    problems,
    warnings: found.warnings,
    canStart: problems.length === 0,
  };
}
