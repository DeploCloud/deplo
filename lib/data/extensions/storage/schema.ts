import "server-only";

import {
  type ColumnType,
  DB_NAME,
  type DbColumn,
  type DbSchema,
  type DbSchemaDiff,
  type DbTable,
  diffDbSchema,
} from "@deplocloud/sdk/manifest";
import { sql, type SQL } from "drizzle-orm";

import type { DbTx } from "../../../db/client";
import { quoteIdent } from "../../../deplo-move/tables";
import { resultRows } from "../../deplo-move/rekey";

export const STORAGE_PREFIX = "ext_";
const SCHEMA_NAME = /^ext_[a-z0-9_]{3,48}$/;

type Exec = Pick<DbTx, "execute">;

/** The Postgres schema an extension keeps its data in: `ext_<slug>`, with `-` as `_`. */
export const storageSchema = (slug: string) =>
  `${STORAGE_PREFIX}${slug.replaceAll("-", "_")}`;

// A slug never holds `_`, so the mapping goes both ways.
export const slugOfSchema = (schema: string) =>
  schema.slice(STORAGE_PREFIX.length).replaceAll("_", "-");

export const isStorageSchema = (name: string) => SCHEMA_NAME.test(name);

/** A name checked against the only shapes Deplo writes, then quoted anyway. */
export function ident(name: string, kind: "schema" | "name" = "name"): SQL {
  if (!(kind === "schema" ? SCHEMA_NAME : DB_NAME).test(name))
    throw new Error(`"${name}" is not a name Deplo writes.`);
  return sql.raw(quoteIdent(name));
}

export const tableRef = (schema: string, table: string) =>
  sql`${ident(schema, "schema")}.${ident(table)}`;

const literal = (s: string) => `'${s.replaceAll("'", "''")}'`;

// The SDK checked every default against its column type.
function defaultSql(c: DbColumn): string {
  const v = c.default!;
  if (c.type === "timestamptz")
    return v === "now" ? "now()" : `${literal(String(v))}::timestamptz`;
  return typeof v === "string" ? literal(v) : String(v);
}

function columnSql(name: string, c: DbColumn): SQL {
  ident(name);
  const parts = [quoteIdent(name), c.type];
  if (!c.nullable) parts.push("not null");
  if (c.default !== undefined) parts.push(`default ${defaultSql(c)}`);
  return sql.raw(parts.join(" "));
}

const columnList = (cols: string[]) =>
  sql.join(
    cols.map((c) => ident(c)),
    sql`, `,
  );

// Postgres names the index itself, unique in the schema.
const indexSql = (schema: string, table: string, cols: string[]) =>
  sql`create index on ${tableRef(schema, table)} (${columnList(cols)})`;

/** The shape Deplo built in `schema`, read back from Postgres; null when there is no such schema. */
export async function liveDbSchema(
  exec: Exec,
  schema: string,
): Promise<DbSchema | null> {
  ident(schema, "schema");
  const exists = resultRows(
    await exec.execute(
      sql`select 1 from pg_namespace where nspname = ${schema}`,
    ),
  );
  if (exists.length === 0) return null;
  const tables: Record<string, DbTable> = {};
  const columns = resultRows<{
    t: string;
    c: string;
    type: string;
    nullable: string;
    def: string | null;
  }>(
    await exec.execute(sql`
      select table_name::text as t, column_name::text as c, data_type::text as type,
        is_nullable::text as nullable, column_default::text as def
      from information_schema.columns where table_schema = ${schema} and table_name <> 'kv'
      order by table_name, ordinal_position`),
  );
  for (const r of columns) {
    const type = FROM_PG[r.type];
    if (!type) throw new Error(`${schema}.${r.t}.${r.c} is a ${r.type}.`);
    const col: DbColumn = { type };
    if (r.nullable === "YES") col.nullable = true;
    const def = parseDefault(r.def, type);
    if (def !== undefined) col.default = def;
    if (!Object.hasOwn(tables, r.t))
      tables[r.t] = { columns: {}, primaryKey: [] };
    tables[r.t].columns[r.c] = col;
  }
  const keys = resultRows<{ t: string; c: string }>(
    await exec.execute(sql`
      select tc.table_name::text as t, k.column_name::text as c
      from information_schema.table_constraints tc
      join information_schema.key_column_usage k
        on k.constraint_schema = tc.constraint_schema and k.constraint_name = tc.constraint_name
      where tc.constraint_type = 'PRIMARY KEY' and tc.table_schema = ${schema}
      order by tc.table_name, k.ordinal_position`),
  );
  for (const r of keys) tables[r.t]?.primaryKey.push(r.c);
  const indexed = resultRows<{ t: string; idx: string; c: string }>(
    await exec.execute(sql`
      select t.relname::text as t, i.indexrelid::text as idx, a.attname::text as c
      from pg_index i
      join pg_class t on t.oid = i.indrelid
      join pg_namespace s on s.oid = t.relnamespace
      cross join lateral unnest(i.indkey::int2[]) with ordinality as k(n, o)
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.n
      where s.nspname = ${schema} and not i.indisprimary and t.relname <> 'kv'
      order by t.relname, i.indexrelid, k.o`),
  );
  const byIndex = new Map<string, { t: string; cols: string[] }>();
  for (const r of indexed) {
    if (!byIndex.has(r.idx)) byIndex.set(r.idx, { t: r.t, cols: [] });
    byIndex.get(r.idx)!.cols.push(r.c);
  }
  for (const { t, cols } of byIndex.values()) {
    const table = tables[t];
    if (table) (table.indexes ??= []).push(cols);
  }
  return { tables };
}

const FROM_PG: Record<string, ColumnType> = {
  text: "text",
  integer: "integer",
  bigint: "bigint",
  boolean: "boolean",
  real: "real",
  "timestamp with time zone": "timestamptz",
};

// Postgres prints `'2024-01-01 08:00:00+00'`: the same instant as the ISO string it was given.
const iso = (v: string) =>
  new Date(v.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")).toISOString();

function parseDefault(
  raw: string | null,
  type: ColumnType,
): DbColumn["default"] {
  if (raw === null) return undefined;
  if (raw === "now()") return "now";
  const quoted = /^'([\s\S]*)'::[a-z ]+$/.exec(raw);
  const v = quoted ? quoted[1].replaceAll("''", "'") : raw;
  if (type === "text") return v;
  if (type === "boolean") return v === "true";
  if (type === "timestamptz") return iso(v);
  return Number(v);
}

// Timestamps compared as instants, as liveDbSchema reads them back.
function normalized(s: DbSchema | null): DbSchema | null {
  if (!s) return null;
  const tables: Record<string, DbTable> = {};
  for (const [name, t] of Object.entries(s.tables)) {
    const columns: Record<string, DbColumn> = {};
    for (const [c, col] of Object.entries(t.columns))
      columns[c] =
        col.type === "timestamptz" &&
        typeof col.default === "string" &&
        col.default !== "now"
          ? { ...col, default: iso(col.default) }
          : col;
    tables[name] = { ...t, columns };
  }
  return { tables };
}

/** What installing `declared` over the data kept in `schema` adds, and in `errors` what it would drop or change. */
export async function storageDiff(
  exec: Exec,
  schema: string,
  declared: DbSchema | null,
): Promise<DbSchemaDiff> {
  return diffDbSchema(await liveDbSchema(exec, schema), normalized(declared));
}

/** What installing `declared` over the data kept in `schema` would drop or change; empty when it only adds. */
export async function storageChanges(
  exec: Exec,
  schema: string,
  declared: DbSchema | null,
): Promise<string[]> {
  return (await storageDiff(exec, schema, declared)).errors;
}

/** Creates or extends `schema` to `declared` plus Deplo's `kv`; touches nothing and returns the changes when it would not only add. */
export async function applyStorage(
  exec: Exec,
  schema: string,
  declared: DbSchema | null,
): Promise<string[]> {
  const next = normalized(declared);
  const diff = diffDbSchema(await liveDbSchema(exec, schema), next);
  if (diff.errors.length) return diff.errors;
  const s = ident(schema, "schema");
  await exec.execute(sql`create schema if not exists ${s}`);
  await exec.execute(
    sql`create table if not exists ${s}."kv" ("key" text primary key, "value" text not null, "updated_at" timestamptz not null default now())`,
  );
  const tables = next?.tables ?? {};
  for (const name of diff.addedTables) {
    const t = tables[name];
    const cols = Object.entries(t.columns).map(([c, col]) => columnSql(c, col));
    await exec.execute(
      sql`create table ${tableRef(schema, name)} (${sql.join(cols, sql`, `)}, primary key (${columnList(t.primaryKey)}))`,
    );
    for (const cols of t.indexes ?? [])
      await exec.execute(indexSql(schema, name, cols));
  }
  for (const { table, column } of diff.addedColumns)
    await exec.execute(
      sql`alter table ${tableRef(schema, table)} add column ${columnSql(column, tables[table].columns[column])}`,
    );
  for (const { table, column } of diff.relaxedColumns)
    await exec.execute(
      sql`alter table ${tableRef(schema, table)} alter column ${ident(column)} drop not null`,
    );
  for (const { table, columns } of diff.addedIndexes)
    await exec.execute(indexSql(schema, table, columns));
  return [];
}

/** Every extension schema in this database, installed or left behind. */
export async function storageSchemas(exec: Exec): Promise<string[]> {
  return resultRows<{ s: string }>(
    await exec.execute(
      sql`select nspname::text as s from pg_namespace where nspname like ${`${STORAGE_PREFIX}%`} order by 1`,
    ),
  )
    .map((r) => r.s)
    .filter(isStorageSchema);
}
