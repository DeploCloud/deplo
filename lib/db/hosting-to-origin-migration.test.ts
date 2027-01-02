import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { makeEmptyTestPg } from "./test-harness";

const DIR = path.join(process.cwd(), "lib", "db", "migrations");
const AT = "2027-01-01T00:00:00.000Z";

const MANIFEST = {
  slug: "hosting",
  name: "Origin",
  profile: "hosting",
  version: "0.2.8",
  compat: { apiVersion: "v1", deploMin: "1.0.0", deploMax: null },
  permissions: ["teams.quota", "hosting.settings.write"],
  functions: { plans: { userPermission: "ext.hosting.manage_products" } },
  description: "For hosting providers",
};

/** A database as Deplo 1.0.1 left it, then the migration. */
async function migrated(profile: "hosting" | "standard") {
  const pg = await makeEmptyTestPg();
  const apply = async (file: string) => {
    const sql = readFileSync(path.join(DIR, file), "utf8");
    for (const s of sql.split("--> statement-breakpoint"))
      if (s.trim()) await pg.exec(s);
  };
  const files = readdirSync(DIR)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  const at = files.findIndex((f) => f.endsWith("_hosting_to_origin.sql"));
  for (const f of files.slice(0, at)) await apply(f);
  // Only the columns the migration reads matter here.
  await pg.exec(`
    do $$ declare c record; begin
      for c in select conrelid::regclass::text t, conname n from pg_constraint
        where contype = 'f' and connamespace = 'public'::regnamespace
      loop execute format('alter table %s drop constraint %I', c.t, c.n); end loop;
      for c in select a.attrelid::regclass::text t, a.attname n from pg_attribute a
        where a.attrelid in ('activities'::regclass, 'env_vars'::regclass, 'ip_assignments'::regclass)
          and a.attnum > 0 and a.attnotnull and a.attidentity = '' and a.attname <> 'id'
      loop execute format('alter table %s alter column %I drop not null', c.t, c.n); end loop;
    end $$;
    insert into instance_settings (id, profile, updated_at) values ('default', '${profile}', '${AT}');
    insert into extension_installations
      (id, slug, version, manifest, verified, origin, signed_by, installed_at, updated_at)
      values ('ext_1', 'hosting', '0.2.8', '${JSON.stringify(MANIFEST)}', true,
        '${profile === "hosting" ? "profile" : "upload"}', 'production', '${AT}', '${AT}');
    insert into extension_settings (slug, name, type, value_enc, updated_at)
      values ('hosting', 'grace', 'string', 'sealed', '${AT}');
    insert into extension_destinations (slug, origin, approved_by, approved_at)
      values ('hosting', 'https://billing.acme.com', 'Anna', '${AT}');
    insert into team_role_capabilities (role_id, capability)
      values ('role_1', 'ext.hosting.view_customers'), ('role_1', 'deploy_apps');
    insert into extension_user_grants (user_id, permission, granted_at)
      values ('usr_1', 'ext.hosting.manage_products', '${AT}');
    insert into activities (id, actor, actor_extension)
      values ('act_1', 'hosting', 'hosting'), ('act_2', 'Anna', 'hosting'), ('act_3', 'hosting', null);
    insert into env_vars (id, created_by_extension) values ('env_1', 'hosting');
    insert into ip_assignments (id, assigned_by, released_by)
      values ('ip_1', 'Anna via hosting', null), ('ip_2', 'Anna', 'hosting');
    create schema ext_hosting;
    create table ext_hosting.customers (id text);
    insert into ext_hosting.customers values ('c_1');`);
  await apply(files[at]!);
  const rows = async (sql: string) =>
    (await pg.query(sql, [], { rowMode: "array" })).rows as unknown[][];
  return { pg, rows };
}

test("a Deplo installed for hosting providers keeps everything under Origin", async () => {
  const { pg, rows } = await migrated("hosting");
  try {
    assert.deepEqual(await rows(`select profile from instance_settings`), [
      ["origin"],
    ]);
    assert.deepEqual(
      await rows(
        `select id, slug, version, manifest from extension_installations`,
      ),
      [
        [
          "ext_1",
          "origin",
          "0.2.8",
          {
            ...MANIFEST,
            slug: "origin",
            profile: "origin",
            // Stopped until the version that asks by the new names is down.
            compat: { ...MANIFEST.compat, deploMax: "1.0.0" },
            permissions: ["teams.quota", "origin.settings.write"],
            functions: {
              plans: { userPermission: "ext.origin.manage_products" },
            },
          },
        ],
      ],
    );
    assert.deepEqual(await rows(`select id from ext_origin.customers`), [
      ["c_1"],
    ]);
    assert.deepEqual(
      await rows(
        `select slug from extension_settings union all select slug from extension_destinations`,
      ),
      [["origin"], ["origin"]],
    );
    assert.deepEqual(
      await rows(
        `select capability from team_role_capabilities union all select permission from extension_user_grants order by 1`,
      ),
      [
        ["deploy_apps"],
        ["ext.origin.manage_products"],
        ["ext.origin.view_customers"],
      ],
    );
    assert.deepEqual(
      await rows(`select actor, actor_extension from activities order by id`),
      [
        ["origin", "origin"],
        ["Anna", "origin"],
        ["hosting", null],
      ],
    );
    assert.deepEqual(
      await rows(
        `select created_by_extension from env_vars union all select assigned_by from ip_assignments union all select released_by from ip_assignments`,
      ),
      [["origin"], ["Anna via origin"], ["Anna"], [null], ["origin"]],
    );
  } finally {
    await pg.close();
  }
});

test("a standard Deplo is left as it is, an extension called hosting included", async () => {
  const { pg, rows } = await migrated("standard");
  try {
    assert.deepEqual(
      await rows(
        `select slug, manifest->>'slug' from extension_installations union all select capability, '' from team_role_capabilities where capability like 'ext.%'`,
      ),
      [
        ["hosting", "hosting"],
        ["ext.hosting.view_customers", ""],
      ],
    );
    assert.deepEqual(await rows(`select id from ext_hosting.customers`), [
      ["c_1"],
    ]);
  } finally {
    await pg.close();
  }
});
