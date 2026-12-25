import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_PUBLIC_URL = "https://old.example";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import type { MoveHello } from "../../deplo-move/protocol";
import { apps } from "../../db/schema/control-plane/apps";
import { ipAssignments } from "../../db/schema/control-plane/network";
import {
  MOVE_FILENAME_HEADER,
  MOVE_PEER_HEADER,
  MOVE_PEER_URL_HEADER,
  type MoveStep,
  type WorkloadRef,
} from "../../deplo-move/protocol";
import { seedApp } from "../app-graph-test-helpers";
import { TEAM_A } from "../identity-test-helpers";
import {
  moveFiles,
  moveHostPath,
  moveImage,
  moveUpload,
  moveVolume,
} from "./source-streams";
import { moveWorkload } from "./source-workload";
import {
  MAIN,
  MAIN_VOLUME,
  NEW,
  PEER,
  SRV,
  WEB,
  agent,
  copying,
  drain,
  fakeAgent,
  mint,
  resetSourceFixture,
  seedMain,
  seedWeb,
  text,
  undoSourceFixture,
  unreachable,
} from "./source-test-helpers";
import { POST } from "@/app/api/deplo-move/[step]/route";

let db: TestDb;
let pg: PGlite;
let dataDir: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  dataDir = mkdtempSync(join(tmpdir(), "deplo-move-source-"));
});

after(async () => {
  undoSourceFixture();
  __resetTestDb();
  await pg.close();
  rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(() => resetSourceFixture(db, pg, dataDir));

async function route(
  step: MoveStep | string,
  init: { code?: string; peer?: string; body?: unknown; raw?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { [MOVE_PEER_URL_HEADER]: NEW };
  if (init.code) headers.authorization = `Bearer ${init.code}`;
  if (init.peer !== "") headers[MOVE_PEER_HEADER] = init.peer ?? PEER;
  return POST(
    new Request(`https://old.example/api/deplo-move/${step}`, {
      method: "POST",
      headers,
      body: init.raw ?? JSON.stringify(init.body ?? {}),
    }),
    { params: Promise.resolve({ step }) },
  );
}

const errorOf = async (res: Response) =>
  (await res.json()) as { error: string; code?: number };

test("a data step refuses anything its workload does not own", async () => {
  await seedWeb();
  await seedMain();
  const caller = await copying();
  const refusals: [string, () => Promise<unknown>][] = [
    [
      "another app's volume",
      () => moveVolume(caller, { ...WEB, volume: "deplo-other-data" }),
    ],
    [
      "the database's volume through the app",
      () => moveVolume(caller, { ...WEB, volume: MAIN_VOLUME }),
    ],
    [
      "a path it does not mount",
      () => moveHostPath(caller, { ...WEB, path: "/etc" }),
    ],
    [
      "the docker socket",
      () => moveHostPath(caller, { ...WEB, path: "/var/run/docker.sock" }),
    ],
    ["files of a database", () => moveFiles(caller, MAIN)],
    ["files of an app without any", () => moveFiles(caller, WEB)],
    [
      "an image another app built",
      () => moveImage(caller, { ...WEB, imageRef: "deplo/other:1" }),
    ],
    [
      "an image that never deployed",
      () => moveImage(caller, { ...WEB, imageRef: "deplo/web:2" }),
    ],
    ["an archive of an app built from git", () => moveUpload(caller, WEB)],
  ];
  for (const [what, attempt] of refusals)
    await assert.rejects(attempt(), { status: 409 }, what);
  assert.deepEqual(
    agent.calls.filter((c) => !c.startsWith("stop")),
    [],
    "nothing reached an export",
  );

  assert.equal(
    await text(moveVolume(caller, { ...MAIN, volume: MAIN_VOLUME })),
    `volume:${MAIN_VOLUME}|end`,
  );
  assert.equal(
    await text(
      moveHostPath(caller, {
        ...WEB,
        path: "/srv/web-uploads/",
        allowFile: true,
      }),
    ),
    "hostpath:/srv/web-uploads:true|end",
  );
  assert.equal(
    await text(moveImage(caller, { ...WEB, imageRef: "deplo/web:1" })),
    "image:deplo/web:1:false|end",
    "never removed from the old server",
  );
});

test("an uploaded app hands over the archive it builds from", async () => {
  await seedApp(db, {
    id: "prj_site",
    slug: "site",
    serverId: SRV,
    source: "upload",
    repo: null,
  });
  const dir = join(dataDir, "uploads", "prj_site", "upl_1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "archive.tar.gz"), "the archive");
  const site: WorkloadRef = { kind: "app", id: "prj_site" };
  await db
    .update(apps)
    .set({
      uploadId: "upl_1",
      uploadFilename: "site v2.tar.gz",
      uploadPath: join(dir, "archive.tar.gz"),
      uploadSize: 11,
    })
    .where(eq(apps.id, site.id));
  const caller = await copying();
  assert.deepEqual((await moveWorkload(caller, site)).upload, {
    filename: "site v2.tar.gz",
  });
  const archive = await moveUpload(caller, site);
  assert.equal(archive.filename, "site v2.tar.gz");
  assert.equal(
    Buffer.concat(await drain(archive.chunks)).toString(),
    "the archive",
  );

  const res = await route("upload", { code: caller.code, body: site });
  assert.equal(res.status, 200);
  assert.equal(
    res.headers.get(MOVE_FILENAME_HEADER),
    encodeURIComponent("site v2.tar.gz"),
  );
  assert.equal(await res.text(), "the archive");

  await db
    .update(apps)
    .set({ uploadPath: "/etc/passwd" })
    .where(eq(apps.id, site.id));
  assert.equal((await moveWorkload(caller, site)).upload, null);
  await assert.rejects(moveUpload(caller, site), { status: 409 });
});

test("the route refuses a missing or wrong code, and a wrong peer", async () => {
  assert.equal((await route("hello")).status, 401);
  assert.equal((await route("hello", { code: "dmove_nope" })).status, 401);
  assert.equal((await route("hello", { code: "deplo_token" })).status, 401);
  assert.equal((await route("teleport", { code: "x" })).status, 404);
  for (const gone of ["freeze", "csr", "install", "thaw"])
    assert.equal((await route(gone, { code: "x" })).status, 404, gone);

  const { code } = await mint();
  assert.equal((await route("hello", { code, peer: "" })).status, 400);
  assert.equal((await route("hello", { code, raw: "{nope" })).status, 400);
  await db.insert(ipAssignments).values(
    [null, "2026-12-02T00:00:00.000Z"].map((releasedAt, i) => ({
      id: `ipa_${i}`,
      serverId: "srv_1",
      address: "203.0.113.40",
      teamId: i ? "team_gone" : TEAM_A,
      teamName: "A",
      assignedBy: "staff",
      assignedAt: "2026-12-01T00:00:00.000Z",
      releasedAt,
    })),
  );
  const ok = await route("hello", { code });
  assert.equal(ok.status, 200);
  const said = (await ok.json()) as MoveHello;
  assert.equal(said.state, "bound");
  assert.equal(said.dedicatedIpTeams?.length, 1);

  const wrong = await route("hello", { code, peer: "intruder" });
  assert.equal(wrong.status, 403);
  assert.match((await errorOf(wrong)).error, /another/);
});

test("the route streams the dump and each data step as raw bytes", async () => {
  await seedWeb();
  const { code } = await mint();
  await route("hello", { code });
  const dump = await route("dump", { code });
  assert.equal(dump.status, 200);
  assert.equal(dump.headers.get("content-type"), "application/x-ndjson");
  assert.equal(await dump.text(), '{"kind":"begin"}\n{"kind":"end"}\n');

  const info = await route("workload", { code, body: WEB });
  assert.equal(info.status, 200);
  assert.equal(((await info.json()) as { slug: string }).slug, "web");

  const volume = await route("volume", {
    code,
    body: { ...WEB, volume: "deplo-web-data" },
  });
  assert.equal(volume.status, 200);
  assert.equal(volume.headers.get("content-type"), "application/octet-stream");
  assert.equal(await volume.text(), "volume:deplo-web-data|end");

  const notOwned = await route("volume", {
    code,
    body: { ...WEB, volume: "deplo-other-data" },
  });
  assert.equal(notOwned.status, 409, "a 404 would read as an empty volume");
  assert.deepEqual(Object.keys(await errorOf(notOwned)), ["error"]);

  agent.exportError = Object.assign(new Error("5 NOT_FOUND: no such volume"), {
    code: 5,
  });
  const missing = await route("volume", {
    code,
    body: { ...WEB, volume: "deplo-web-data" },
  });
  assert.equal(missing.status, 404, "the agent's NOT_FOUND, still JSON");
  assert.deepEqual(await errorOf(missing), {
    error: "5 NOT_FOUND: no such volume",
    code: 5,
  });

  agent.exportError = new Error("/srv/web-uploads is a file, not a directory");
  const file = await route("hostpath", {
    code,
    body: { ...WEB, path: "/srv/web-uploads", allowFile: false },
  });
  assert.equal(file.status, 409);
  assert.match((await errorOf(file)).error, /is a file, not a directory/);

  agent.exportError = null;
  agent.emptyExport = true;
  const empty = await route("files", {
    code,
    body: { kind: "app", id: "prj_none" },
  });
  assert.equal(empty.status, 404, "no such app");
  const image = await route("image", {
    code,
    body: { ...WEB, imageRef: "deplo/web:1" },
  });
  assert.equal(image.status, 204, "nothing to send");

  unreachable();
  const down = await route("pause", { code, body: WEB });
  assert.equal(down.status, 424, "never a 502: that reads as this panel down");
  assert.match((await errorOf(down)).error, /^prj_web: /);
  const downStream = await route("volume", {
    code,
    body: { ...WEB, volume: "deplo-web-data" },
  });
  assert.equal(downStream.status, 424);

  fakeAgent();
  const cancel = await route("cancel", { code });
  assert.deepEqual(await cancel.json(), { ok: true });
  assert.equal((await route("hello", { code })).status, 401);
});

test("an installed extension hands over its package, a removed one nothing", async () => {
  await pg.exec(`delete from extension_installations;
    insert into extension_installations (id, slug, version, manifest, installed_at)
    values ('ext_up', 'uptime', '1.0.0', '{}', now());`);
  const dir = join(dataDir, "extensions", "ext_up");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.depx"), "the package");
  const caller = await copying();

  const res = await route("extension", {
    code: caller.code,
    body: { id: "ext_up" },
  });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "the package");

  await pg.exec(`update extension_installations
    set status = 'removed', removed_at = now() where id = 'ext_up'`);
  const gone = await route("extension", {
    code: caller.code,
    body: { id: "ext_up" },
  });
  assert.equal(gone.status, 409);
  const unknown = await route("extension", {
    code: caller.code,
    body: { id: "../etc" },
  });
  assert.equal(unknown.status, 409);
});
