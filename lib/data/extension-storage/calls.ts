import "server-only";

import {
  type Manifest,
  STORAGE_CALLS,
  STORAGE_LIMITS,
  type StorageCall,
  type StorageDeleteInput,
  type StorageInsertInput,
  type StorageReadInput,
  type StorageSelectInput,
  type StorageUpdateInput,
  type StorageWriteInput,
} from "@deplocloud/sdk/manifest";
import { eq, sql, type SQL } from "drizzle-orm";

import { getDb } from "../../db/client";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { V1Error } from "../../extensions/host/v1";
import { DEFAULT_QUOTA_MB } from "../../extensions/manifest-diff";
import { rateLimit } from "../../security";
import { resultRows } from "../deplo-move/rekey";
import { ident, storageSchema, tableRef } from "./schema";

// The SDK's own cap for a package with no profile; past it only the profile's extension goes.
const COMMON_QUOTA_MB = 100;
const MB = 1024 * 1024;
const RECLAIM_EVERY_MS = 10 * 60_000;
/** The panel holds an answer whole: past these, a run could take all of its memory. */
export const ANSWER_MB = 8;
export const RUN_ANSWERS_MB = 64;

/** The bytes of storage a run has read so far. */
export interface StorageRead {
  bytes: number;
}

type Scalar = string | number | boolean | null;
type Where = NonNullable<StorageSelectInput["where"]>;

/** A storage call the Judge refuses after its permission: a name not declared, or a write over quota. */
export interface StorageRefusal {
  code: "BAD_INPUT" | "CONFLICT";
  reason: string;
  message: string;
}

// The table a call names and every column it touches; null for the key-value calls.
function namesIn(
  call: StorageCall,
  input: Record<string, unknown>,
): { table: string; columns: string[] } | null {
  const keys = (o: unknown) => Object.keys((o ?? {}) as object);
  switch (call) {
    case "storage.read":
    case "storage.write":
      return null;
    case "storage.select": {
      const i = input as StorageSelectInput;
      return {
        table: i.table,
        columns: [
          ...(i.columns ?? []),
          ...keys(i.where),
          ...(i.orderBy ?? []).map((o) => o.column),
        ],
      };
    }
    case "storage.insert": {
      const i = input as StorageInsertInput;
      return { table: i.table, columns: i.rows.flatMap(keys) };
    }
    case "storage.update": {
      const i = input as StorageUpdateInput;
      return { table: i.table, columns: [...keys(i.where), ...keys(i.set)] };
    }
    case "storage.delete": {
      const i = input as StorageDeleteInput;
      return { table: i.table, columns: keys(i.where) };
    }
  }
}

const likeColumns = (where: Where = {}) =>
  Object.entries(where).flatMap(([c, cond]) =>
    cond !== null && typeof cond === "object" && cond.like !== undefined
      ? [c]
      : [],
  );

/** Bytes the extension's tables take, indexes included. */
export async function storageBytes(schema: string): Promise<number> {
  const [row] = resultRows<{ bytes: string }>(
    await getDb().execute(sql`
      select coalesce(sum(pg_total_relation_size(c.oid)), 0)::text as bytes
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relkind = 'r'`),
  );
  return Number(row?.bytes ?? 0);
}

// Postgres keeps the space of deleted rows: without this, an extension that prunes its data stays over quota.
async function reclaim(schema: string): Promise<boolean> {
  const { ok } = await rateLimit(`extension-reclaim:${schema}`, {
    limit: 1,
    windowMs: RECLAIM_EVERY_MS,
  });
  if (!ok) return false;
  const tables = resultRows<{ name: string }>(
    await getDb().execute(sql`
      select tablename::text as name from pg_tables where schemaname = ${schema}`),
  );
  try {
    for (const { name } of tables)
      await getDb().execute(sql`vacuum full ${tableRef(schema, name)}`);
  } catch (e) {
    console.error(`[extensions] reclaiming space in ${schema} failed:`, e);
  }
  return true;
}

/** What the Judge checks on a storage call once its permission passed; `profile` once profileInstallation confirmed it. */
export async function storageRefusal(
  installationId: string,
  call: StorageCall,
  input: Record<string, unknown>,
  profile: boolean,
): Promise<StorageRefusal | null> {
  const [row] = await getDb()
    .select({
      slug: extensionInstallations.slug,
      manifest: extensionInstallations.manifest,
    })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, installationId));
  if (!row) return null;
  const schema = storageSchema(row.slug);
  const names = namesIn(call, input);
  if (names) {
    const declared = new Map(
      resultRows<{ c: string; type: string }>(
        await getDb().execute(sql`
          select column_name::text as c, data_type::text as type from information_schema.columns
          where table_schema = ${schema} and table_name = ${names.table} and table_name <> 'kv'`),
      ).map((r) => [r.c, r.type]),
    );
    if (declared.size === 0)
      return {
        code: "BAD_INPUT",
        reason: "not a declared table",
        message: `No table "${names.table}" in db/schema.json.`,
      };
    const unknown = names.columns.find((c) => !declared.has(c));
    if (unknown)
      return {
        code: "BAD_INPUT",
        reason: "not a declared column",
        message: `No column "${unknown}" in table "${names.table}".`,
      };
    const notText = likeColumns(input.where as Where | undefined).find(
      (c) => declared.get(c) !== "text",
    );
    if (notText)
      return {
        code: "BAD_INPUT",
        reason: "like on a column that is not text",
        message: `Column "${notText}" of "${names.table}" is not text.`,
      };
  }
  if (STORAGE_CALLS[call] === "storage.write" && call !== "storage.delete") {
    const quotaMb = Math.min(
      (row.manifest as Partial<Manifest>).storage?.quotaMb ?? DEFAULT_QUOTA_MB,
      profile ? Infinity : COMMON_QUOTA_MB,
    );
    const over = async () => (await storageBytes(schema)) > quotaMb * MB;
    if ((await over()) && (!(await reclaim(schema)) || (await over())))
      return {
        code: "CONFLICT",
        reason: "over the storage quota",
        message: `Storage quota exceeded: this extension may keep ${quotaMb} MB.`,
      };
  }
  return null;
}

const OPS = {
  eq: "=",
  ne: "<>",
  lt: "<",
  lte: "<=",
  gt: ">",
  gte: ">=",
  like: "ilike",
};

// Every condition must hold; a bare value is eq, and eq or ne null is IS [NOT] NULL.
function whereSql(where: Where | undefined): SQL {
  const parts: SQL[] = [];
  for (const [column, cond] of Object.entries(where ?? {})) {
    const c = ident(column);
    const ops =
      cond !== null && typeof cond === "object"
        ? (cond as Partial<Record<keyof typeof OPS, Scalar>>)
        : { eq: cond };
    for (const [op, v] of Object.entries(ops) as [keyof typeof OPS, Scalar][]) {
      if (v === undefined) continue;
      if (v === null && (op === "eq" || op === "ne"))
        parts.push(sql`${c} is ${sql.raw(op === "ne" ? "not " : "")}null`);
      else parts.push(sql`${c} ${sql.raw(OPS[op])} ${v}`);
    }
  }
  return parts.length ? sql` where ${sql.join(parts, sql` and `)}` : sql``;
}

// No run lasts longer, so nobody waits for a query past it.
const timed = (q: SQL) =>
  getDb().transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout = '10s'`);
    return tx.execute(q);
  });

const changed = async (q: SQL) =>
  resultRows<{ n: number }>(
    await timed(
      sql`with w as (${q} returning 1) select count(*)::int as n from w`,
    ),
  )[0].n;

function overAnswer(read: StorageRead): V1Error {
  const run = read.bytes + ANSWER_MB * MB > RUN_ANSWERS_MB * MB;
  return new V1Error(
    "BAD_INPUT",
    run
      ? `One run may read ${RUN_ANSWERS_MB} MB of storage.`
      : `One answer may hold ${ANSWER_MB} MB: ask for fewer rows or columns.`,
  );
}

// JSON from Postgres itself, so a bigint or a timestamp reads the same on every driver.
// Past the limit it sends nulls, so the panel never holds what it refuses.
async function select(q: SQL, read: StorageRead) {
  const max = Math.min(ANSWER_MB * MB, RUN_ANSWERS_MB * MB - read.bytes);
  const rows = resultRows<{ j: string | null }>(
    await timed(sql`
      select case when sum(octet_length(j)) over (rows unbounded preceding) <= ${max}::bigint then j end as j
      from (select row_to_json(r.*)::text as j from (${q}) r offset 0) t`),
  ).map(({ j }) => {
    if (j === null) throw overAnswer(read);
    return j;
  });
  take(rows, read);
  return rows.map((j) => JSON.parse(j) as Record<string, unknown>);
}

// Calls that ran beside this one may have used up the run's part meanwhile.
function take(texts: string[], read: StorageRead): void {
  const bytes = texts.reduce((n, t) => n + Buffer.byteLength(t), 0);
  if (read.bytes + bytes > RUN_ANSWERS_MB * MB) throw overAnswer(read);
  read.bytes += bytes;
}

/** Runs one storage call in the extension's own schema; names were checked by the Judge, values travel as parameters. */
export async function runStorageCall(
  slug: string,
  call: StorageCall,
  input: Record<string, unknown>,
  read: StorageRead = { bytes: 0 },
): Promise<unknown> {
  const schema = storageSchema(slug);
  const kv = tableRef(schema, "kv");
  switch (call) {
    case "storage.read": {
      const { key } = input as StorageReadInput;
      const [row] = resultRows<{ value: string }>(
        await timed(sql`select "value" from ${kv} where "key" = ${key}`),
      );
      if (!row) return null;
      take([row.value], read);
      return JSON.parse(row.value);
    }
    case "storage.write": {
      const { key, value } = input as StorageWriteInput;
      await timed(sql`
        insert into ${kv} ("key", "value", "updated_at") values (${key}, ${JSON.stringify(value)}, now())
        on conflict ("key") do update set "value" = excluded."value", "updated_at" = now()`);
      return null;
    }
    case "storage.select": {
      const i = input as StorageSelectInput;
      const cols = i.columns
        ? sql.join(
            i.columns.map((c) => ident(c)),
            sql`, `,
          )
        : sql`*`;
      const order = i.orderBy?.length
        ? sql` order by ${sql.join(
            i.orderBy.map(
              (o) =>
                sql`${ident(o.column)} ${sql.raw(o.direction === "desc" ? "desc" : "asc")}`,
            ),
            sql`, `,
          )}`
        : sql``;
      const limit = i.limit ?? STORAGE_LIMITS.selectLimit;
      return select(
        sql`select ${cols} from ${tableRef(schema, i.table)}${whereSql(i.where)}${order} limit ${limit} offset ${i.offset ?? 0}`,
        read,
      );
    }
    case "storage.insert": {
      const i = input as StorageInsertInput;
      const columns = [...new Set(i.rows.flatMap((r) => Object.keys(r)))];
      const values = i.rows.map(
        (r) =>
          sql`(${sql.join(
            columns.map((c) =>
              Object.hasOwn(r, c) ? sql`${r[c]}` : sql`default`,
            ),
            sql`, `,
          )})`,
      );
      return {
        count: await changed(
          sql`insert into ${tableRef(schema, i.table)} (${sql.join(
            columns.map((c) => ident(c)),
            sql`, `,
          )}) values ${sql.join(values, sql`, `)}`,
        ),
      };
    }
    case "storage.update": {
      const i = input as StorageUpdateInput;
      const set = sql.join(
        Object.entries(i.set).map(([c, v]) => sql`${ident(c)} = ${v}`),
        sql`, `,
      );
      return {
        count: await changed(
          sql`update ${tableRef(schema, i.table)} set ${set}${whereSql(i.where)}`,
        ),
      };
    }
    case "storage.delete": {
      const i = input as StorageDeleteInput;
      return {
        count: await changed(
          sql`delete from ${tableRef(schema, i.table)}${whereSql(i.where)}`,
        ),
      };
    }
  }
}
