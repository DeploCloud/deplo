import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import { getTemplateVariant } from "./catalog";
import { fakeCatalog } from "./release-test-helpers";
import {
  getStoreRelease,
  latestStoreRelease,
  storeReleaseNumbers,
} from "./releases";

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

const family = {
  name: "Notes",
  slug: "notes",
  logo: null,
  accent: null,
  variants: [
    {
      name: "Default",
      slug: "default",
      shortDescription: "A short description of the app.",
      description: "A long enough description of the app.",
      category: {
        name: "CMS",
        slug: "cms",
        icon: "globe",
        description: "Blogs, sites and the tools around them.",
      },
      developedBy: { label: "Acme", url: "https://example.com" },
      links: { website: "https://example.com" },
      lastUpdate: "2026-01-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      logo: null,
      accent: null,
      images: [],
      files: {
        config: "/files/notes/default/template.toml",
        compose: "/files/notes/default/docker-compose.yml",
      },
    },
  ],
};

test("a variant with releases is read from its latest one, any other from its files", async () => {
  catalog.files.set("/templates/notes", JSON.stringify(family));
  catalog.files.set(
    "/files/notes/default/docker-compose.yml",
    compose("latest"),
  );
  catalog.files.set("/files/notes/default/template.toml", "");

  const managed = await getTemplateVariant("notes", "default");
  assert.equal(managed?.compose, compose("2"));
  assert.deepEqual(managed?.release, { number: 2, version: "2.0.0" });

  // Unsigned files never stand in for a release that is refused.
  catalog.put(3, { compose: compose("3") }, catalog.stranger().privateKey);
  await assert.rejects(getTemplateVariant("notes", "default"), untrusted);

  catalog.numbers.length = 0;
  catalog.forget();
  const plain = await getTemplateVariant("notes", "default");
  assert.equal(plain?.compose, compose("latest"));
  assert.equal(plain?.release, null);
});
