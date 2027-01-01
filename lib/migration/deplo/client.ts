import { createHmac } from "node:crypto";

import { deriveKey } from "../../crypto";
import type { SourceCredential } from "../source";
import {
  REQUEST_TIMEOUT_MS,
  openStream,
  panelSaid,
  refuseRedirect,
  sendRequest,
  type PanelIdentity,
} from "../transport";
import { DEPLO_EXPORT_VERSION, type DeploExport } from "./export-shape";
import {
  translateError,
  userError,
  type UserError,
} from "../../i18n/user-error";
import { reportText } from "../report-text";

const DEPLO_PANEL: PanelIdentity = { name: "Deplo" };

// A source older than the request answers it as one naming neither a volume nor a path.
export class DeploTooOldError extends Error {}

export function tooOldFor(
  key: "old.image" | "old.runningDatabase",
  stream: AsyncIterable<Buffer>,
): AsyncIterable<Buffer> {
  return (async function* () {
    try {
      yield* stream;
    } catch (e) {
      if (e instanceof Error && /Name a volume or a host path/.test(e.message))
        throw new DeploTooOldError(reportText(key));
      throw e;
    }
  })();
}

function headers(c: SourceCredential): Record<string, string> {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "User-Agent": "deplo",
    Authorization: `Bearer ${c.apiKey}`,
  };
}

async function refusal(res: Response): Promise<UserError> {
  const text = await res.text().catch(() => "");
  let said = panelSaid(text);
  try {
    const body = JSON.parse(text) as {
      error?: unknown;
      errors?: { message?: unknown }[];
    };
    if (typeof body.error === "string") said = body.error;
    else if (typeof body.errors?.[0]?.message === "string")
      said = body.errors[0].message;
  } catch {}
  if (res.status === 401)
    return userError(
      said
        ? "migrations.deplo.tokenRefusedSaid"
        : "migrations.deplo.tokenRefused",
      {
        said,
        recipe: (l) => translateError(l, "migrations.deplo.tokenRecipe"),
      },
    );
  return said
    ? userError("migrations.deplo.answeredSaid", { status: res.status, said })
    : userError("migrations.deplo.answered", { status: res.status });
}

async function graphql<T>(
  c: SourceCredential,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const res = await sendRequest(
    c.baseUrl,
    `${c.baseUrl}/api/graphql`,
    {
      method: "POST",
      headers: headers(c),
      body: JSON.stringify({ query, variables }),
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
    DEPLO_PANEL,
  );
  refuseRedirect(res, DEPLO_PANEL);
  if (!res.ok) throw await refusal(res);
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    errors?: { message?: string }[];
  } | null;
  const said = body?.errors?.[0]?.message;
  if (said) throw userError("migrations.deplo.said", { said });
  if (!body?.data) throw userError("migrations.deplo.nothingToRead");
  return body.data;
}

export async function viewerTeam(
  c: SourceCredential,
): Promise<{ id: string; name: string } | null> {
  const d = await graphql<{ viewerTeam: { id: string; name: string } | null }>(
    c,
    "query { viewerTeam { id name } }",
  );
  return d.viewerTeam;
}

const EXPORT_TTL_MS = 60_000;
const cached = new Map<string, { at: number; value: Promise<DeploExport> }>();

// Keyed, not a bare digest: the entry outlives the request, so the key must not be the token.
const keyOf = (c: SourceCredential) =>
  createHmac("sha256", deriveKey("migration-cache"))
    .update(`${c.baseUrl}|${c.apiKey}`)
    .digest("hex");

async function fetchExport(c: SourceCredential): Promise<DeploExport> {
  const d = await graphql<{ migrationExport: DeploExport | null }>(
    c,
    "query { migrationExport }",
  ).catch((e: Error) => {
    if (/Cannot query field "migrationExport"/.test(e.message))
      throw userError("migrations.deplo.tooOldToHandOver");
    // The gate of the export: a token without Reveal secret values.
    if (/Not authorized to resolve Query\.migrationExport/.test(e.message))
      throw userError("migrations.coolify.cannotReadValues", {
        recipe: (l) => translateError(l, "migrations.deplo.tokenRecipe"),
      });
    throw e;
  });
  const x = d.migrationExport;
  if (!x || typeof x !== "object")
    throw userError("migrations.deplo.nothingToRead");
  if (x.version !== DEPLO_EXPORT_VERSION)
    throw userError(
      x.version > DEPLO_EXPORT_VERSION
        ? "migrations.deplo.newer"
        : "migrations.deplo.older",
    );
  return x;
}

// Read many times per migration, so one answer serves a minute; a failed read is never kept.
export function exportOf(c: SourceCredential): Promise<DeploExport> {
  const key = keyOf(c);
  const hit = cached.get(key);
  if (hit && Date.now() - hit.at < EXPORT_TTL_MS) return hit.value;
  const value = fetchExport(c);
  cached.set(key, { at: Date.now(), value });
  value.catch(() => cached.delete(key));
  return value;
}

export function forgetExport(c: SourceCredential): void {
  cached.delete(keyOf(c));
}

export function __resetDeploExportsForTest(): void {
  cached.clear();
}

export type WorkloadKind = "app" | "database";

export async function workloadRunning(
  c: SourceCredential,
  kind: WorkloadKind,
  id: string,
): Promise<boolean | null> {
  // A literal, not a variable: an older Deplo types these ids String!, a newer one ID!.
  const at = JSON.stringify(id);
  const field =
    kind === "app"
      ? `appRuntime(appId: ${at})`
      : `databaseRuntime(databaseId: ${at})`;
  const d = await graphql<{
    runtime: { running?: number | null; unreachable?: boolean | null } | null;
  }>(c, `query { runtime: ${field} { running unreachable } }`, {});
  if (!d.runtime || d.runtime.unreachable) return null;
  return (d.runtime.running ?? 0) > 0;
}

export async function setRunning(
  c: SourceCredential,
  kind: WorkloadKind,
  id: string,
  running: boolean,
): Promise<void> {
  if (kind === "database")
    await graphql(
      c,
      `mutation ($running: Boolean!) { setDatabaseRunning(id: ${JSON.stringify(id)}, running: $running) { id } }`,
      { running },
    );
  else
    await graphql(
      c,
      `mutation { ${running ? "startApp" : "stopApp"}(id: ${JSON.stringify(id)}) { id } }`,
      {},
    );
}

interface DataRequest {
  kind: WorkloadKind;
  id: string;
  volume?: string;
  hostPath?: string;
  allowFile?: boolean;
  check?: string[];
  upload?: boolean;
  image?: string;
  dump?: boolean;
  recipient?: string;
}

async function dataResponse(
  c: SourceCredential,
  body: DataRequest,
  signal: AbortSignal,
): Promise<Response> {
  return openStream(
    c.baseUrl,
    `${c.baseUrl}/api/migration/export`,
    {
      method: "POST",
      headers: headers(c),
      body: JSON.stringify(body),
      redirect: "manual",
      signal,
    },
    DEPLO_PANEL,
  );
}

export async function checkData(
  c: SourceCredential,
  body: Omit<DataRequest, "volume" | "hostPath">,
): Promise<{ reachable: boolean; present: string[] | null }> {
  const res = await dataResponse(
    c,
    body,
    AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  );
  if (!res.ok) throw await refusal(res);
  return (await res.json()) as { reachable: boolean; present: string[] | null };
}

// Same contract as an agent's export stream: a 404 is the agent's NOT_FOUND, so the copy reads it as "nothing there".
export function streamData(
  c: SourceCredential,
  body: DataRequest,
): AsyncIterable<Buffer> {
  return (async function* () {
    const aborter = new AbortController();
    try {
      const res = await dataResponse(c, body, aborter.signal);
      if (res.status === 204) return;
      if (!res.ok) {
        const notFound = res.status === 404;
        const err = new Error((await refusal(res)).message) as Error & {
          code?: number;
        };
        if (notFound) err.code = 5;
        throw err;
      }
      if (!res.body) return;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>)
        yield Buffer.from(chunk);
    } finally {
      aborter.abort();
    }
  })();
}
