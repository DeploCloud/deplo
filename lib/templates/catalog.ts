import "server-only";

import { z } from "zod";
import { MAX_LOGO_BYTES } from "@/lib/apps/logo-shared";
import { templatesApiBase } from "./api-base";
import {
  apiTemplateSchema,
  slugSchema,
  storefrontSchema,
  templateAssetPathSchema,
  templateListQuerySchema,
  templatesResponseSchema,
} from "./schema";
import type {
  ApiTemplate,
  CatalogTemplate,
  Storefront,
  TemplateListQuery,
} from "./types";

const CATALOG_TTL = 300;
const STOREFRONT_TTL = 60;
const IMAGE_TTL = 3600;
const TIMEOUT_MS = 10_000;
const REFRESH_DELAY_MS = 1_000;

function apiUrl(path: string): string {
  return `${templatesApiBase()}${path}`;
}

export function templateAssetUrl(path: string): string {
  return apiUrl(templateAssetPathSchema.parse(path));
}

function get(
  url: string,
  accept: string,
  revalidate = CATALOG_TTL,
  tags = ["templates"],
) {
  return fetch(url, {
    headers: { Accept: accept },
    ...(revalidate
      ? { cache: "force-cache", next: { revalidate, tags } }
      : { cache: "no-store" }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Held<T> {
  at: number;
  value?: T;
  loading?: Promise<T>;
}

// Kept in memory and refreshed behind the reader, so a page never waits for the catalog twice.
function held<T>(name: string, ttl: number, load: (last?: T) => Promise<T>) {
  const key = Symbol.for(`deplo.templates.${name}`);
  return async (): Promise<T> => {
    const cell = ((globalThis as Record<symbol, unknown>)[key] ??= {
      at: 0,
    }) as Held<T>;
    const last = cell.value;
    if (last !== undefined && Date.now() - cell.at < ttl * 1000) return last;
    // Reading the catalog takes ~100ms of CPU: a refresh waits until this reader has its page.
    cell.loading ??= (
      last === undefined
        ? load()
        : pause(REFRESH_DELAY_MS).then(() => load(last))
    )
      .then((value) => {
        cell.value = value;
        cell.at = Date.now();
        return value;
      })
      .finally(() => {
        cell.loading = undefined;
      });
    if (last === undefined) return cell.loading;
    cell.loading.catch(() => {});
    return last;
  };
}

// The service writes English and leaves out templates with inputs unasked; one older than either refuses the parameters.
async function getForPanel(path: string, locale: string, revalidate?: number) {
  const params = new URLSearchParams({ inputs: "1" });
  if (locale !== "en") params.set("locale", locale);
  const sep = path.includes("?") ? "&" : "?";
  const url = apiUrl(`${path}${sep}${params}`);
  const response = await get(url, "application/json", revalidate);
  return response.status === 400
    ? get(apiUrl(path), "application/json", revalidate)
    : response;
}

// Never through Next's cache: what it reads is held in memory, and two caches would answer twice as old.
async function fetchJson<T>(
  path: string,
  schema: z.ZodType<T>,
  locale = "en",
): Promise<T> {
  const response = await getForPanel(path, locale, 0);
  if (!response.ok)
    throw new Error(`Template catalog returned ${response.status}.`);
  return schema.parse(await response.json());
}

/** One of a variant's files, as the template service has it. */
export async function templateFile(
  path: string,
  slug: string,
): Promise<string> {
  const response = await get(
    templateAssetUrl(path),
    "text/plain",
    CATALOG_TTL,
    ["templates", `template:${slug}`],
  );
  if (!response.ok)
    throw new Error(`Template catalog returned ${response.status}.`);
  return response.text();
}

export async function getTemplates(
  query: TemplateListQuery = {},
  locale?: string,
) {
  const parsed = templateListQuerySchema.parse(query);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(parsed))
    if (value !== undefined) params.set(key, String(value));
  return fetchJson(`/templates?${params}`, templatesResponseSchema, locale);
}

function withAssetUrls(t: ApiTemplate): CatalogTemplate {
  return {
    ...t,
    logo: t.logo ? templateAssetUrl(t.logo) : null,
    variants: t.variants.map((variant) => ({
      ...variant,
      logo: variant.logo ? templateAssetUrl(variant.logo) : null,
      images: variant.images.map(templateAssetUrl),
    })),
  };
}

const publishedStorefront = held<Storefront | null>(
  "storefront",
  STOREFRONT_TTL,
  (last) =>
    fetchJson("/storefront", storefrontSchema).catch(() => last ?? null),
);

// Featured apps are data: until the template service publishes a storefront, the page has none.
const NO_STOREFRONT: Storefront = {
  stories: [],
  collections: [],
  constellation: { top: [], bottom: [], searches: [], backdrop: [] },
};

/** The storefront the template service publishes, or an empty one. */
export async function getStorefront(): Promise<Storefront> {
  const storefront = (await publishedStorefront()) ?? NO_STOREFRONT;
  return {
    ...storefront,
    stories: storefront.stories.map((story) => ({
      ...story,
      image: templateAssetUrl(story.image),
    })),
  };
}

const catalogs = new Map<string, () => Promise<CatalogTemplate[]>>();

/** The whole catalog in the panel language `locale`, English where the service has no translation. */
export function listCatalog(locale = "en"): Promise<CatalogTemplate[]> {
  let read = catalogs.get(locale);
  if (!read) {
    read = held(`catalog.${locale}`, CATALOG_TTL, () => fetchCatalog(locale));
    catalogs.set(locale, read);
  }
  return read();
}

/** One template as the store lists it; the service is asked only for one the list does not have yet. */
export async function getCatalogTemplate(
  slug: string,
  locale = "en",
): Promise<CatalogTemplate | null> {
  const listed = (await listCatalog(locale).catch(() => [])).find(
    (t) => t.slug === slug,
  );
  if (listed) return listed;
  const template = await getTemplate(slug, locale);
  return template && withAssetUrls(template);
}

async function fetchCatalog(locale: string): Promise<CatalogTemplate[]> {
  const first = await getTemplates({ page: 1, limit: 100 }, locale);
  const rest = await Promise.all(
    Array.from(
      { length: Math.max(0, first.pagination.totalPages - 1) },
      (_, i) => getTemplates({ page: i + 2, limit: 100 }, locale),
    ),
  );
  return [first, ...rest].flatMap((page) => page.data).map(withAssetUrls);
}

export async function getTemplate(slug: string, locale = "en") {
  const safe = slugSchema.safeParse(slug);
  if (!safe.success) return null;

  const response = await getForPanel(`/templates/${safe.data}`, locale);
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error(`Template catalog returned ${response.status}.`);

  return apiTemplateSchema.parse(await response.json());
}

export async function getTemplateVariant(
  templateSlug: string,
  variantSlug: string,
  locale = "en",
) {
  const template = slugSchema.safeParse(templateSlug);
  const variant = slugSchema.safeParse(variantSlug);
  if (!template.success || !variant.success) return null;

  const family = await getTemplate(template.data, locale);
  if (!family) return null;

  const selected = family.variants.find(({ slug }) => slug === variant.data);
  if (!selected) return null;

  const [compose, config] = await Promise.all([
    templateFile(selected.files.compose, template.data),
    templateFile(selected.files.config, template.data),
  ]);
  return { ...family, variant: selected, compose, config };
}

export async function templateImageBytes(url: string): Promise<Buffer | null> {
  try {
    const response = await get(url, "image/webp", IMAGE_TTL);
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > MAX_LOGO_BYTES) return null;
    return bytes;
  } catch {
    return null;
  }
}

export async function templateLogoDataUri(
  path: string | null,
): Promise<string | null> {
  if (!path) return null;
  const bytes = await templateImageBytes(templateAssetUrl(path));
  return bytes ? `data:image/webp;base64,${bytes.toString("base64")}` : null;
}
