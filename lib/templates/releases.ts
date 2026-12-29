import "server-only";

import { createHash, createPublicKey, verify } from "node:crypto";

import { z } from "zod";

import { userError } from "../i18n/user-error";
import { LOCALES, type Locale } from "../i18n/locales";
import { DEPLO_VERSION, versionAtLeast } from "../version";
import { templatesApiBase } from "./api-base";
import { held } from "./held";
import { RELEASE_KEYS } from "./release-keys";
import { slugSchema } from "./schema";

const RELEASES_TTL = 300;
const TIMEOUT_MS = 10_000;
const MAX_FILE_BYTES = 1024 * 1024;

const number = z.number().int().positive();
const checksum = z.string().regex(/^sha256:[0-9a-f]{64}$/);

const indexSchema = z.object({
  releases: z.array(
    z.object({
      template: slugSchema,
      variant: slugSchema,
      numbers: z.array(number),
    }),
  ),
});

const stepSchema = z.object({
  service: z.string().min(1).max(200),
  command: z.string().min(1).max(20_000),
  timeoutSeconds: z.number().int().min(1).max(86_400),
});
export type StoreStep = z.infer<typeof stepSchema>;

// Read before the rest: a release made for a newer Deplo may hold what this one cannot read.
const headSchema = z.object({
  type: z.literal("deplo-store-release"),
  template: slugSchema,
  variant: slugSchema,
  release: number,
  minDeplo: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
});

const releaseSchema = headSchema
  .extend({
    version: z.string().min(1).max(80),
    publishedAt: z.iso.datetime(),
    auto: z.boolean(),
    security: z.boolean(),
    message: z
      .object(
        Object.fromEntries(
          LOCALES.map((l) => [l, z.string().trim().min(1).max(2_000)]),
        ) as Record<Locale, z.ZodString>,
      )
      .nullable(),
    steps: z.object({
      before: z.array(stepSchema).max(50),
      after: z.array(stepSchema).max(50),
    }),
    files: z.object({
      "docker-compose.yml": checksum,
      "template.toml": checksum,
    }),
  })
  .refine((r) => r.auto || r.message !== null);

export type StoreRelease = Omit<
  z.infer<typeof releaseSchema>,
  "type" | "files"
> & { compose: string; config: string };

interface Verified {
  meetsThisDeplo: boolean;
  release: Promise<StoreRelease>;
}

const nameOf = (template: string, variant: string) =>
  variant === "default" ? template : `${template}/${variant}`;

// Its own catalog names its own key, which then replaces the embedded ones.
function trustedKeys(): readonly string[] {
  const own = process.env.DEPLO_TEMPLATES_PUBLIC_KEY?.trim();
  if (!own) return RELEASE_KEYS;
  return [
    own.includes("BEGIN PUBLIC KEY")
      ? own
      : Buffer.from(own, "base64").toString("utf8"),
  ];
}

function signedByUs(bytes: Buffer, signature: string): boolean {
  const sig = Buffer.from(signature.trim(), "base64");
  return trustedKeys().some((pem) => {
    try {
      const key = createPublicKey(pem);
      return (
        key.asymmetricKeyType === "ed25519" && verify(null, bytes, key, sig)
      );
    } catch {
      return false;
    }
  });
}

async function read(path: string): Promise<Buffer | null> {
  const response = await fetch(`${templatesApiBase()}${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error(`Template catalog returned ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > MAX_FILE_BYTES)
    throw new Error(`Template catalog returned a file too large: ${path}.`);
  return bytes;
}

const index = held("releases", RELEASES_TTL, async () => {
  const bytes = await read("/releases");
  const { releases } = bytes
    ? indexSchema.parse(JSON.parse(bytes.toString("utf8")))
    : { releases: [] };
  return new Map(
    releases.map((r) => [
      `${r.template}/${r.variant}`,
      [...new Set(r.numbers)].sort((a, b) => a - b),
    ]),
  );
});

/** Every variant that has releases, as `template/variant`, with its release numbers in order. */
export async function storeReleaseIndex(): Promise<
  ReadonlyMap<string, readonly number[]>
> {
  return index().catch((e) => {
    console.warn("[deplo] the App Store's releases could not be read:", e);
    throw userError("apps.store.catalogSilent");
  });
}

/** The releases of one variant, oldest first; none when the catalog has none for it. */
export async function storeReleaseNumbers(
  template: string,
  variant: string,
): Promise<readonly number[]> {
  return (await storeReleaseIndex()).get(`${template}/${variant}`) ?? [];
}

const verified = new Map<string, Promise<Verified>>();

function verifiedRelease(
  template: string,
  variant: string,
  n: number,
): Promise<Verified> {
  const key = [
    templatesApiBase(),
    process.env.DEPLO_TEMPLATES_PUBLIC_KEY ?? "",
    template,
    variant,
    n,
  ].join("\n");
  let known = verified.get(key);
  if (!known) {
    known = fetchRelease(template, variant, n);
    verified.set(key, known);
    // Only what was proven is kept: a failure is asked for again.
    known.catch(() => verified.delete(key));
  }
  return known;
}

async function fetchRelease(
  template: string,
  variant: string,
  n: number,
): Promise<Verified> {
  const app = nameOf(template, variant);
  const refused = (why: string, e?: unknown) => {
    console.warn(`[deplo] release ${n} of ${app} was refused: ${why}`, e ?? "");
    return userError("apps.store.untrusted", { app });
  };
  if (
    !slugSchema.safeParse(template).success ||
    !slugSchema.safeParse(variant).success ||
    !number.safeParse(n).success
  )
    throw userError("apps.templateUnavailable");
  const file = async (name: string) => {
    const bytes = await read(
      `/releases/${template}/${variant}/${n}/${name}`,
    ).catch((e) => {
      console.warn(`[deplo] ${name} of release ${n} of ${app}:`, e);
      throw userError("apps.store.catalogSilent");
    });
    if (!bytes) throw userError("apps.store.releaseGone", { app });
    return bytes;
  };

  const [bytes, signature] = await Promise.all([
    file("release.json"),
    file("release.sig"),
  ]);
  if (!signedByUs(bytes, signature.toString("utf8")))
    throw refused("its signature is not one this Deplo trusts");
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString("utf8"));
  } catch (e) {
    throw refused("it is not JSON", e);
  }
  const head = headSchema.safeParse(raw);
  if (!head.success) throw refused("it is malformed", head.error);
  if (
    head.data.template !== template ||
    head.data.variant !== variant ||
    head.data.release !== n
  )
    throw refused("it is the release of something else");

  const release = async (): Promise<StoreRelease> => {
    const parsed = releaseSchema.safeParse(raw);
    if (!parsed.success) throw refused("it is malformed", parsed.error);
    const { files, ...rest } = parsed.data;
    const [compose, config] = await Promise.all(
      (["docker-compose.yml", "template.toml"] as const).map(async (name) => {
        const content = await file(name);
        const sum = createHash("sha256").update(content).digest("hex");
        if (files[name] !== `sha256:${sum}`)
          throw refused(`${name} is not the one it was signed with`);
        return content.toString("utf8");
      }),
    );
    return { ...rest, compose: compose!, config: config! };
  };
  let loading: Promise<StoreRelease> | undefined;
  return {
    meetsThisDeplo: versionAtLeast(DEPLO_VERSION, head.data.minDeplo),
    get release() {
      loading ??= release().catch((e) => {
        loading = undefined;
        throw e;
      });
      return loading;
    },
  };
}

/** One release, proven to be the one asked for and signed by a key this Deplo trusts. */
export async function getStoreRelease(
  template: string,
  variant: string,
  n: number,
): Promise<StoreRelease> {
  return (await verifiedRelease(template, variant, n)).release;
}

/** Whether this Deplo is new enough for a release. */
export async function runsStoreRelease(
  template: string,
  variant: string,
  n: number,
): Promise<boolean> {
  return (await verifiedRelease(template, variant, n)).meetsThisDeplo;
}

/** The newest release this Deplo can run; null when the variant has none. */
export async function latestStoreRelease(
  template: string,
  variant: string,
): Promise<StoreRelease | null> {
  const numbers = await storeReleaseNumbers(template, variant);
  for (const n of numbers.toReversed())
    if (await runsStoreRelease(template, variant, n))
      return getStoreRelease(template, variant, n);
  return null;
}

/** The newest release of every variant that has them, as `template/variant`; one that cannot be read is left out. */
export async function latestStoreReleases(): Promise<
  ReadonlyMap<string, StoreRelease>
> {
  const index = await storeReleaseIndex().catch(() => null);
  const latest = await Promise.all(
    [...(index?.keys() ?? [])].map(async (key) => {
      const [template, variant] = key.split("/") as [string, string];
      const release = await latestStoreRelease(template, variant).catch(
        () => null,
      );
      return release && ([key, release] as const);
    }),
  );
  return new Map(latest.filter((entry) => entry !== null));
}
