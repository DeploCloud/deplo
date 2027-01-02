import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import { getCatalogTemplate, getStorefront, listCatalog } from "./catalog";
import { templatesApiBase } from "./api-base";

const HELD = [
  "catalog.en",
  "catalog.it",
  "catalog.pt-BR",
  "storefront.en",
  "storefront.it",
].map((n) => Symbol.for(`deplo.templates.${n}`));
const STALE = 5 * 60_000;
const realFetch = globalThis.fetch;

let asked: string[] = [];
let locales: (string | null)[] = [];
let inputs: (string | null)[] = [];
let refuseParams = false;
let names: string[] = [];
let down = false;
let storefront: unknown = null;

const template = (slug: string, folder = "") => ({
  name: slug,
  slug,
  logo: `/images/${slug}/logo.webp`,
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
      images: [`/images/${slug}/default/${folder}1.webp`],
      ...(slug === "keyed" && {
        inputs: [{ env: "API_KEY", label: "API key", help: "Your key." }],
      }),
      files: {
        config: `/files/${slug}/default/template.toml`,
        compose: `/files/${slug}/default/docker-compose.yml`,
      },
    },
  ],
});

function answer(url: URL): unknown {
  if (url.pathname === "/storefront") return storefront;
  if (url.pathname !== "/templates")
    return template(url.pathname.split("/").pop()!);
  const total = names.length;
  const locale = url.searchParams.get("locale");
  return {
    data: names.map((slug) => template(slug, locale ? `${locale}/` : "")),
    pagination: { page: 1, limit: 100, total, totalPages: 1 },
  };
}

const forget = () => {
  for (const key of HELD) delete (globalThis as Record<symbol, unknown>)[key];
};
const refreshed = async () => {
  mock.timers.tick(1_000);
  await new Promise((r) => setImmediate(r));
};
const slugs = async () => (await listCatalog()).map((t) => t.slug);

beforeEach(() => {
  forget();
  asked = [];
  locales = [];
  inputs = [];
  refuseParams = false;
  names = ["one"];
  down = false;
  storefront = null;
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: STALE });
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    asked.push(url.pathname);
    locales.push(url.searchParams.get("locale"));
    inputs.push(url.searchParams.get("inputs"));
    const params = url.searchParams;
    if (refuseParams && (params.has("locale") || params.has("inputs")))
      return Response.json(
        { error: "Unknown query parameters: inputs, locale." },
        { status: 400 },
      );
    return down
      ? new Response("down", { status: 503 })
      : Response.json(answer(url));
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
  forget();
});

test("readers at once share one read, and the next finds it in memory", async () => {
  await Promise.all([listCatalog(), listCatalog()]);
  await listCatalog();
  assert.deepEqual(asked, ["/templates"]);
});

test("an old catalog is answered at once and refreshed behind the reader", async () => {
  await listCatalog();
  names = ["one", "two"];
  mock.timers.tick(STALE);
  assert.deepEqual(await slugs(), ["one"]);
  await refreshed();
  assert.deepEqual(await slugs(), ["one", "two"]);
});

test("an app with translated screenshots stays in the catalog", async () => {
  for (const locale of ["it", "pt-BR"]) {
    const [listed] = await listCatalog(locale);
    assert.equal(
      listed?.variants[0].images[0],
      `${templatesApiBase()}/images/one/default/${locale}/1.webp`,
    );
  }
});

test("a catalog service that goes down leaves the last catalog standing", async () => {
  await listCatalog();
  down = true;
  mock.timers.tick(STALE);
  await listCatalog();
  await refreshed();
  assert.deepEqual(await slugs(), ["one"]);
});

test("with nothing in memory a failure is told, and the next reader tries again", async () => {
  down = true;
  await assert.rejects(listCatalog(), /503/);
  down = false;
  assert.deepEqual(await slugs(), ["one"]);
});

test("the storefront is empty until one is published, then the last published", async () => {
  const empty = {
    stories: [],
    collections: [],
    constellation: { top: [], bottom: [], searches: [], backdrop: [] },
  };
  assert.deepEqual(await getStorefront(), empty);
  const story = { slug: "one", headline: "One" };
  storefront = {
    ...empty,
    stories: [{ ...story, image: "/images/storefront/one.webp" }],
  };
  mock.timers.tick(STALE);
  await getStorefront();
  await refreshed();
  const published = await getStorefront();
  assert.deepEqual(published.stories, [
    { ...story, image: `${templatesApiBase()}/images/storefront/one.webp` },
  ]);
  down = true;
  mock.timers.tick(STALE);
  await getStorefront();
  await refreshed();
  assert.deepEqual(await getStorefront(), published);
});

test("the storefront is asked for, and held, in the panel's language", async () => {
  await getStorefront("it");
  await getStorefront("it");
  await getStorefront();
  assert.deepEqual(asked, ["/storefront", "/storefront"]);
  assert.deepEqual(locales, ["it", null]);
});

test("a listed template is answered from memory, a newer one is asked for", async () => {
  await listCatalog();
  asked = [];
  const listed = await getCatalogTemplate("one");
  assert.match(listed!.logo!, /^https:\/\/.+\/images\/one\/logo\.webp$/);
  assert.deepEqual(asked, []);
  assert.equal((await getCatalogTemplate("brand-new"))?.slug, "brand-new");
  assert.deepEqual(asked, ["/templates/brand-new"]);
});

test("each language is read and held on its own, English without asking for it", async () => {
  await listCatalog("it");
  await listCatalog();
  await listCatalog("it");
  assert.deepEqual(locales, ["it", null]);
});

test("a service older than its translations is read in English", async () => {
  refuseParams = true;
  assert.deepEqual(
    (await listCatalog("it")).map((t) => t.slug),
    ["one"],
  );
  assert.deepEqual(locales, ["it", null]);
});

test("templates that ask for a value at deploy are asked for, with their inputs", async () => {
  names = ["one", "keyed"];
  const [one, keyed] = await listCatalog();
  assert.deepEqual(inputs, ["1"]);
  assert.deepEqual(one.variants[0].inputs, []);
  assert.deepEqual(keyed.variants[0].inputs, [
    { env: "API_KEY", label: "API key", help: "Your key.", secret: false },
  ]);
});
