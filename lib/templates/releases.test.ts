import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import { DEPLO_VERSION, versionAtLeast } from "../version";
import { getTemplateVariant } from "./catalog";
import { catalogEntry, fakeCatalog } from "./release-test-helpers";
import {
  getStoreRelease,
  latestStoreRelease,
  storeReleaseNumbers,
} from "./releases";
import { UNSIGNED_VARIANTS } from "./unsigned-variants";

const compose = (tag: string) =>
  `services:\n  web:\n    image: acme/notes:${tag}\n`;

let catalog: ReturnType<typeof fakeCatalog>;

beforeEach(() => {
  mock.method(console, "warn", () => {});
  catalog = fakeCatalog();
  catalog.install();
  catalog.put(1, { compose: compose("1"), config: "[variables]\n" });
  catalog.put(2, { compose: compose("2") });
});

const get = (n: number) => getStoreRelease("notes", "default", n);
const untrusted = { key: "apps.store.untrusted" };

test("a signed release is read whole, and kept in memory", async () => {
  const r = await get(1);
  assert.equal(r.release, 1);
  assert.equal(r.version, "1.0.0");
  assert.equal(r.compose, compose("1"));
  assert.equal(r.config, "[variables]\n");
  assert.deepEqual(r.steps, { before: [], after: [] });
  catalog.state.asked = [];
  assert.equal((await get(1)).compose, compose("1"));
  assert.deepEqual(catalog.state.asked, []);
});

test("the key can be given as base64 of its PEM", async () => {
  process.env.DEPLO_TEMPLATES_PUBLIC_KEY = Buffer.from(
    catalog.keys.pem,
  ).toString("base64");
  assert.equal((await get(1)).release, 1);
});

test("a key of its own replaces the embedded ones, and an unreadable one trusts nothing", async () => {
  delete process.env.DEPLO_TEMPLATES_PUBLIC_KEY;
  await assert.rejects(get(1), untrusted);
  process.env.DEPLO_TEMPLATES_PUBLIC_KEY = "not a key";
  await assert.rejects(get(1), untrusted);
});

test("another signer, a changed file and a changed manifest are refused", async () => {
  catalog.put(3, { compose: compose("3") }, catalog.stranger().privateKey);
  await assert.rejects(get(3), untrusted);

  catalog.files.set(
    "/releases/notes/default/1/docker-compose.yml",
    compose("evil"),
  );
  await assert.rejects(get(1), untrusted);

  const manifest = "/releases/notes/default/2/release.json";
  catalog.files.set(
    manifest,
    catalog.files.get(manifest)!.replace('"auto":true', '"auto": true'),
  );
  await assert.rejects(get(2), untrusted);
});

test("a release signed for another app or another number is refused", async () => {
  const other = fakeCatalog("chat");
  other.put(1, { compose: compose("1") }, catalog.keys.privateKey);
  for (const f of ["release.json", "release.sig"]) {
    catalog.files.set(
      `/releases/notes/default/1/${f}`,
      other.files.get(`/releases/chat/default/1/${f}`)!,
    );
    catalog.files.set(
      `/releases/notes/default/3/${f}`,
      catalog.files.get(`/releases/notes/default/2/${f}`)!,
    );
  }
  await assert.rejects(get(1), untrusted);
  await assert.rejects(get(3), untrusted);
});

test("a refused release is asked for again, never remembered", async () => {
  const path = "/releases/notes/default/1/template.toml";
  const good = catalog.files.get(path)!;
  catalog.files.set(path, "evil = true\n");
  await assert.rejects(get(1), untrusted);
  catalog.files.set(path, good);
  assert.equal((await get(1)).release, 1);
});

test("the latest is the newest this Deplo can run, even past one it cannot read", async () => {
  catalog.put(3, { compose: compose("3"), minDeplo: "99.0.0" });
  assert.equal((await latestStoreRelease("notes", "default"))?.release, 2);
  assert.equal(await latestStoreRelease("chat", "default"), null);
});

test("a release made for the very version running here, or a build on top of it, is taken", async () => {
  catalog.put(3, { compose: compose("3"), minDeplo: DEPLO_VERSION });
  assert.equal((await latestStoreRelease("notes", "default"))?.release, 3);
  const needs = "1.0.0-rc.11";
  for (const build of ["1.0.0-rc.11-5-g0724aff", "1.0.0-rc.12", "1.0.0"])
    assert.equal(versionAtLeast(build, needs), true, build);
  assert.equal(versionAtLeast("1.0.0-rc.10-5-g0724aff", needs), false);
});

test("a release that asks something must say it in every language", async () => {
  catalog.put(3, { compose: compose("3"), auto: false });
  assert.equal((await get(3)).message?.["pt-BR"], "Read this (pt-BR)");
});

test("a catalog without releases has none; one that does not answer is an error, never none", async () => {
  assert.deepEqual(await storeReleaseNumbers("notes", "default"), [1, 2]);
  assert.deepEqual(await storeReleaseNumbers("chat", "default"), []);

  catalog.forget();
  catalog.state.down = true;
  await assert.rejects(storeReleaseNumbers("notes", "default"), {
    key: "apps.store.catalogSilent",
  });

  catalog.forget();
  globalThis.fetch = (async () =>
    new Response("missing", { status: 404 })) as typeof fetch;
  assert.deepEqual(await storeReleaseNumbers("notes", "default"), []);
});

const serveFiles = (slug: string) => {
  catalog.files.set(
    `/templates/${slug}`,
    JSON.stringify(catalogEntry).replaceAll("/notes/", `/${slug}/`),
  );
  catalog.files.set(
    `/files/${slug}/default/docker-compose.yml`,
    compose("latest"),
  );
  catalog.files.set(`/files/${slug}/default/template.toml`, "");
};

test("a variant with releases is read from its latest one, never from its files", async () => {
  serveFiles("notes");
  const managed = await getTemplateVariant("notes", "default");
  assert.equal(managed?.compose, compose("2"));
  assert.deepEqual(managed?.release, { number: 2, version: "2.0.0" });

  catalog.put(3, { compose: compose("3") }, catalog.stranger().privateKey);
  await assert.rejects(getTemplateVariant("notes", "default"), untrusted);
});

test("a variant whose releases all need a newer Deplo says so, never read from its files", async () => {
  serveFiles("notes");
  for (const n of [1, 2])
    catalog.put(n, { compose: compose("x"), minDeplo: "99.0.0" });
  await assert.rejects(getTemplateVariant("notes", "default"), {
    key: "apps.store.needsNewerDeplo",
  });
});

test("an app the App Store has not signed is refused, but for the ones known to have no release", async () => {
  catalog.numbers.length = 0;
  catalog.forget();
  serveFiles("notes");
  await assert.rejects(getTemplateVariant("notes", "default"), untrusted);
  assert.ok(!catalog.state.asked.some((path) => path.startsWith("/files/")));

  const [slug, variant] = [...UNSIGNED_VARIANTS][0]!.split("/");
  serveFiles(slug);
  const known = await getTemplateVariant(slug, variant);
  assert.equal(known?.compose, compose("latest"));
  assert.equal(known?.release, null);
});

test("a catalog of the admin's own may sign nothing", async () => {
  catalog.numbers.length = 0;
  catalog.forget();
  serveFiles("notes");
  process.env.DEPLO_TEMPLATES_API_URL = "https://templates.example.com";
  try {
    const own = await getTemplateVariant("notes", "default");
    assert.equal(own?.compose, compose("latest"));
    assert.equal(own?.release, null);
  } finally {
    delete process.env.DEPLO_TEMPLATES_API_URL;
  }
});
