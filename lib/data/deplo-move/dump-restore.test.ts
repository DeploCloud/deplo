import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { symmetricDecrypt } from "better-auth/crypto";
import { tryDecryptSecret } from "../../crypto";
import { MOVE_PROTOCOL, type DumpFrame } from "../../deplo-move/protocol";
import { schemaTag } from "../../deplo-move/schema-tag";
import { MOVE_TABLES, copyOrder, copyPolicy } from "../../deplo-move/tables";
import { USER_1, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { dumpInstance } from "./dump";
import { restoreInstance } from "./restore";
import {
  HOST_IP,
  MAP,
  OPTS,
  PEER,
  Row,
  SELF_IP,
  T0,
  T1,
  baKey,
  becomeNewDeplo,
  collect,
  dumpRestoreFixture,
  generated,
  placed,
  q,
  replay,
  seedOldDeplo,
  snapshotAll,
  sortRows,
} from "./dump-restore-test-helpers";

dumpRestoreFixture();

describe("Deplo move: dump and restore", () => {
  test("copies every table to the new Deplo, placed on its servers and sealed under its key", async () => {
    await seedOldDeplo();
    const old = await snapshotAll();
    const lines = await collect(dumpInstance());
    const frames = lines.map((l) => JSON.parse(l) as DumpFrame);
    assert.deepEqual(frames[0], {
      kind: "begin",
      protocol: MOVE_PROTOCOL,
      schema: schemaTag(),
      tables: copyOrder(),
    });
    assert.ok(
      !lines.some((l) => l.includes("old-session")),
      "sessions are never sent",
    );
    assert.ok(lines.some((l) => l.includes("postgres://app:pw@db/app")));
    assert.ok(
      !frames.some((f) => f.kind === "rows" && f.table === "app_previews"),
      "previews are never sent",
    );

    await becomeNewDeplo();
    const mine = await snapshotAll();
    const progress: number[] = [];
    const res = await restoreInstance(replay(lines), {
      ...OPTS,
      onRows: (n) => progress.push(n),
    });
    const now = await snapshotAll();

    const copied = copyOrder().reduce((n, t) => n + old.get(t)!.length, 0);
    assert.deepEqual(res, { rows: copied, unreadable: 1 });
    assert.equal(progress.at(-1), copied);
    assert.deepEqual(frames.at(-1), {
      kind: "end",
      rows: copied,
      unreadable: 1,
    });

    const rehosted: Record<string, (r: Row) => Row> = {
      apps: (r) => ({
        ...r,
        production_url: `https://${generated("web", SELF_IP)}`,
      }),
      domains: (r) =>
        r.id === "dom_auto" ? { ...r, name: generated("web", SELF_IP) } : r,
      backup_runs: (r) => ({ ...r, copied_from: PEER }),
    };
    for (const table of copyOrder()) {
      const policy = copyPolicy(table);
      if (policy.mapped) continue;
      let want = placed(
        table,
        old.get(table)!.map((r) => {
          const row = { ...r };
          for (const c of policy.nullOnCopy ?? []) row[c] = null;
          return row;
        }),
      );
      if (policy.keepTarget) {
        const kept = mine.get(table)![0];
        want = want.map((r) => {
          const row = { ...r };
          for (const c of policy.keepTarget ?? []) row[c] = kept[c];
          return row;
        });
      }
      if (rehosted[table]) want = want.map(rehosted[table]);
      assert.deepEqual(now.get(table), sortRows(want), table);
    }
    for (const [table, policy] of Object.entries(MOVE_TABLES)) {
      if (policy.kind === "copy") continue;
      const want =
        policy.kind === "skip" && policy.clear ? [] : mine.get(table);
      assert.deepEqual(now.get(table), want, table);
    }

    // The old machines never come across; this Deplo keeps its own, with the access of those they replace.
    assert.deepEqual(
      now.get("servers"),
      sortRows(
        mine.get("servers")!.map((s) => ({
          ...s,
          all_teams: s.id !== "srv_new_host",
          // Read back in from each proxy on its next link: the list it was read into is the old Deplo's now.
          certificates_imported_at: null,
        })),
      ),
    );
    assert.deepEqual(now.get("server_teams"), [
      { server_id: "srv_new_host", team_id: TEAM_A },
      { server_id: "srv_new_host", team_id: TEAM_B },
    ]);
    const web = now.get("apps")![0];
    assert.equal(web.server_id, "srv_new_host");
    assert.equal(web.build_server_id, null, "the build server stayed behind");
    assert.deepEqual(
      now
        .get("domains")!
        .map((d) => d.name)
        .sort(),
      [
        generated("api", HOST_IP),
        generated("web", SELF_IP),
        "shop.example.com",
      ].sort(),
      "only a name generated for the app's own old server moves",
    );
    assert.ok(
      now.get("deployments")!.every((d) => d.preview_id === null),
      "previews stay with the old Deplo",
    );
    assert.deepEqual(
      now.get("deployments")!.map((d) => d.server_id),
      ["srv_new_host", "srv_new_host", null],
    );
    assert.equal(
      now.get("backup_destination")!.find((r) => r.id === "dst_disk")!
        .server_id,
      "srv_new_host",
    );
    assert.deepEqual(
      now.get("pending_teardowns")!.map((r) => r.id),
      ["ptd_new"],
    );

    const settings = now.get("instance_settings")![0];
    assert.equal(settings.panel_url, "https://new.deplo.test");
    assert.equal(settings.usage_instance_id, "new-usage");
    assert.equal(settings.booted_version, "0.5.0", "this install's version");
    assert.equal(settings.network_sweep_failed, 0, "its own fleet's");
    assert.equal(settings.agent_rollout_by, "user_new");
    assert.equal(settings.owner_user_id, USER_1);
    assert.equal(settings.log_max_days, 30);
    assert.equal(settings.vapid_private_key_enc, "vapid-private");
    assert.deepEqual(
      now.get("env_vars")!.find((r) => r.id === "env_lost")!.value_enc,
      old.get("env_vars")!.find((r) => r.id === "env_lost")!.value_enc,
    );
    assert.equal(
      now.get("backup_destination")!.find((r) => r.id === "dst_plain")!
        .age_identity_enc,
      null,
    );
    assert.equal(now.get("notification_channels")![0].secret_enc, "");
    assert.equal(now.get("apps")![0].latest_deployment_id, "dep_2");
    assert.equal(
      now.get("folders")!.find((r) => r.id === "fld_leaf")!.parent_id,
      "fld_child",
    );
    assert.equal(now.get("oauth_access_token")![0].session_id, null);

    const raw = await q(`select value_enc from env_vars where id = 'env_db'`);
    const sealed = (raw.rows[0] as { value_enc: string }).value_enc;
    assert.deepEqual(tryDecryptSecret(sealed), {
      ok: true,
      value: "postgres://app:pw@db/app",
    });
    const tf = await q(`select secret from two_factor`);
    assert.equal(
      await symmetricDecrypt({
        key: baKey(),
        data: (tf.rows[0] as { secret: string }).secret,
      }),
      "TOTP-SEED",
    );
  });

  test("a dedicated IP stays with the old machines: history only, and no name keeps it", async () => {
    const IP = "198.51.100.40";
    const HERE = "192.0.2.40";
    await seedOldDeplo();
    await q(
      `insert into server_ip_addresses (server_id, address, kind, created_at)
       values ('srv_worker', $1, 'dedicated', $2)`,
      [IP, T0],
    );
    await q(
      `insert into ip_assignments (id, server_id, address, team_id, team_name, assigned_by, assigned_at, released_by, released_at, release_open)
       values ('ipa_held', 'srv_worker', $1, 'team_a', 'A', 'staff', $2, null, null, false),
         ('ipa_past', 'srv_worker', $1, 'team_b', 'B', 'staff', $2, 'staff', $2, true)`,
      [IP, T0],
    );
    await q(
      `insert into ip_ports_left (assignment_id, kind, workload_id) values ('ipa_past', 'app', 'prj_web')`,
    );
    await q(`update domains set name = $1 where id = 'dom_auto'`, [
      generated("web", IP),
    ]);
    await q(
      `update domains set redirect_to = $1, source = 'redirect' where id = 'dom_custom'`,
      [generated("web", IP)],
    );
    const lines = await collect(dumpInstance());
    await becomeNewDeplo();
    await q(
      `insert into server_ip_addresses (server_id, address, kind, created_at)
       values ('srv_new_host', $1, 'dedicated', $2)`,
      [HERE, T1],
    );
    await restoreInstance(replay(lines), OPTS);

    const pool = await q(`select server_id, address from server_ip_addresses`);
    assert.deepEqual(pool.rows, [{ server_id: "srv_new_host", address: HERE }]);
    const had = await q(
      `select id, server_id, released_by, released_at is null as held, release_open from ip_assignments order by id`,
    );
    assert.deepEqual(had.rows, [
      {
        id: "ipa_held",
        server_id: "srv_new_host",
        released_by: "Deplo",
        held: false,
        release_open: false,
      },
      {
        id: "ipa_past",
        server_id: "srv_new_host",
        released_by: "staff",
        held: false,
        release_open: false,
      },
    ]);
    assert.deepEqual((await q(`select * from ip_ports_left`)).rows, []);
    const names = await q(
      `select id, name, redirect_to from domains where id in ('dom_auto', 'dom_custom') order by id`,
    );
    assert.deepEqual(names.rows, [
      { id: "dom_auto", name: generated("web", SELF_IP), redirect_to: null },
      {
        id: "dom_custom",
        name: "shop.example.com",
        redirect_to: generated("web", SELF_IP),
      },
    ]);
  });

  test("a server here takes every team when any old server it replaces had them", async () => {
    await seedOldDeplo();
    await q(`update servers set all_teams = true where id = 'srv_worker'`);
    const lines = await collect(dumpInstance());
    await becomeNewDeplo();
    await restoreInstance(replay(lines), OPTS);
    const res = await q(`select id, all_teams from servers order by id`);
    assert.deepEqual(res.rows, [
      { id: "srv_new_host", all_teams: true },
      { id: "srv_new_spare", all_teams: true },
    ]);
  });

  test("a workload whose server the map leaves out refuses the copy, and nothing changes", async () => {
    await seedOldDeplo();
    const lines = await collect(dumpInstance());
    await becomeNewDeplo();
    const mine = await snapshotAll();
    const serverMap = new Map(MAP).set("srv_worker", null);
    await assert.rejects(
      restoreInstance(replay(lines), { ...OPTS, serverMap }),
      /is on the old server "worker", which this copy leaves out/,
    );
    await assert.rejects(
      restoreInstance(replay(lines), {
        ...OPTS,
        serverMap: new Map(MAP).set("srv_worker", "srv_gone"),
      }),
      /no longer on this Deplo/,
    );
    assert.deepEqual(await snapshotAll(), mine);
  });

  test("identity columns carry on after the highest value copied", async () => {
    await seedOldDeplo();
    const lines = await collect(dumpInstance());
    await becomeNewDeplo();
    await restoreInstance(replay(lines), OPTS);
    const act = await q(
      `insert into activities (id, team_id, type, message, actor, created_at)
       values ('act_after', 'team_a', 'deploy', 'after', 'user_1', $1) returning seq`,
      [T1],
    );
    assert.equal(Number((act.rows[0] as { seq: number }).seq), 4);
    const log = await q(
      `insert into deployment_logs (deployment_id, ts, level, text) values ('dep_2', $1, 'info', 'later') returning id`,
      [T1],
    );
    const max = await q(
      `select max(id) as m from deployment_logs where text <> 'later'`,
    );
    assert.equal(
      Number((log.rows[0] as { id: number }).id),
      Number((max.rows[0] as { m: number }).m) + 1,
    );
  });

  test("a copy cut short changes nothing on the new Deplo", async () => {
    await seedOldDeplo();
    const lines = await collect(dumpInstance());
    await becomeNewDeplo();
    const mine = await snapshotAll();
    await assert.rejects(
      restoreInstance(replay(lines.slice(0, -1)), OPTS),
      /stopped before it finished\. Nothing was changed here/,
    );
    await assert.rejects(
      restoreInstance(replay([...lines.slice(0, 3), '{"kind":"ro']), OPTS),
      /arrived damaged/,
    );
    assert.deepEqual(await snapshotAll(), mine);
  });

  test("the copy's last writes commit with it: one that fails takes the whole copy back", async () => {
    await seedOldDeplo();
    const lines = await collect(dumpInstance());
    await becomeNewDeplo();
    const mine = await snapshotAll();
    await assert.rejects(
      restoreInstance(replay(lines), {
        ...OPTS,
        commit: async () => {
          throw new Error("the move row could not be written");
        },
      }),
      /could not be written/,
    );
    assert.deepEqual(await snapshotAll(), mine);
  });

  test("a copy from another version is refused before anything is read past it", async () => {
    await seedOldDeplo();
    const lines = await collect(dumpInstance());
    await becomeNewDeplo();
    const mine = await snapshotAll();
    const begin = JSON.parse(lines[0]) as Extract<DumpFrame, { kind: "begin" }>;

    const older = [
      JSON.stringify({ ...begin, schema: "0001_init" }),
      ...lines.slice(1),
    ];
    const pulled = { count: 0 };
    await assert.rejects(
      restoreInstance(replay(older, pulled), OPTS),
      /Update the old Deplo first/,
    );
    assert.equal(pulled.count, 1);

    const reordered = [
      JSON.stringify({ ...begin, tables: [...begin.tables].reverse() }),
      ...lines.slice(1),
    ];
    await assert.rejects(
      restoreInstance(replay(reordered), OPTS),
      /different versions/,
    );
    assert.deepEqual(await snapshotAll(), mine);
  });

  test("refuses an old Deplo that already has one of this Deplo's servers", async () => {
    await seedOldDeplo();
    const lines = await collect(dumpInstance());
    for (const [id, fingerprint] of [
      ["srv_worker", "sha256:new-host"],
      ["srv_new_host", "sha256:worker"],
    ]) {
      await becomeNewDeplo(id, fingerprint);
      const mine = await snapshotAll();
      const serverMap = new Map([
        ["srv_old_host", id],
        ["srv_worker", id],
      ]);
      await assert.rejects(
        restoreInstance(replay(lines), { ...OPTS, serverMap }),
        /This Deplo's server "new-host" is also the old Deplo's server "worker"/,
      );
      assert.deepEqual(await snapshotAll(), mine);
    }
  });

  test("a reader that stops early ends the snapshot it was reading", async () => {
    await seedOldDeplo();
    for await (const line of dumpInstance()) {
      assert.equal((JSON.parse(line) as DumpFrame).kind, "begin");
      break;
    }
    await q(
      `insert into rate_limits (key, count, reset_at) values ('after', 1, $1)`,
      [T1],
    );
    const res = await q(`select count(*)::int as n from rate_limits`);
    assert.equal((res.rows[0] as { n: number }).n, 1);
  });
});
