import "server-only";

import { parseImageRef, DOCKER_HUB_REGISTRY } from "./image-ref";
import { assertSafeOutboundHost, fetchPublic } from "../outbound-url";

const MANIFEST_ACCEPT = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.docker.distribution.manifest.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
].join(", ");

const UA = "Deplo-Registry-Client";
const DEFAULT_TIMEOUT = 8000;

async function isPublicHttpsUrl(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  try {
    await assertSafeOutboundHost(parsed.hostname, "Registry");
    return true;
  } catch {
    return false;
  }
}

function encodeRepoPath(repository: string): string {
  return repository.split("/").map(encodeURIComponent).join("/");
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<{ status: number; body: T | null; link?: string | null }> {
  if (!(await isPublicHttpsUrl(url))) return { status: 0, body: null };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), init?.timeoutMs ?? DEFAULT_TIMEOUT);
  try {
    const res = await fetchPublic(url, {
      ...init,
      signal: ctrl.signal,
      headers: { "User-Agent": UA, ...(init?.headers ?? {}) },
      cache: "no-store",
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) return { status: 0, body: null };
    let body: T | null = null;
    if (res.ok) {
      body = (await res.json().catch(() => null)) as T | null;
    }
    return { status: res.status, body, link: res.headers.get("link") };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(t);
  }
}

export interface ImageSuggestion {
  name: string;
  description?: string;
  official?: boolean;
  stars?: number;
  pulls?: number;
}

interface HubSearchResponse {
  results?: {
    repo_name: string;
    short_description?: string;
    is_official?: boolean;
    star_count?: number;
    pull_count?: number;
  }[];
}

export async function searchImages(
  query: string,
  limit = 8,
): Promise<ImageSuggestion[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const url = `https://hub.docker.com/v2/search/repositories/?query=${encodeURIComponent(
    q,
  )}&page_size=${Math.min(limit, 25)}`;
  const { body } = await fetchJson<HubSearchResponse>(url);
  if (!body?.results) return [];
  return body.results.slice(0, limit).map((r) => ({
    name: r.repo_name,
    description: r.short_description || undefined,
    official: r.is_official || undefined,
    stars: r.star_count,
    pulls: r.pull_count,
  }));
}

export interface TagSuggestion {
  name: string;
  lastUpdated?: string;
}

interface HubTagsResponse {
  results?: { name: string; last_updated?: string }[];
}

async function dockerHubTags(
  repository: string,
  limit: number,
  filter?: string,
): Promise<TagSuggestion[]> {
  const params = new URLSearchParams({
    page_size: String(Math.min(limit, 100)),
    ordering: "last_updated",
  });
  if (filter) params.set("name", filter);
  const url = `https://hub.docker.com/v2/repositories/${encodeRepoPath(
    repository,
  )}/tags?${params.toString()}`;
  const { body } = await fetchJson<HubTagsResponse>(url);
  if (!body?.results) return [];
  return body.results.map((t) => ({
    name: t.name,
    lastUpdated: t.last_updated,
  }));
}

function parseBearerChallenge(
  header: string | null,
): { realm: string; service?: string } | null {
  if (!header || !/^Bearer /i.test(header)) return null;
  const realm = header.match(/realm="([^"]+)"/i)?.[1];
  if (!realm) return null;
  const service = header.match(/service="([^"]+)"/i)?.[1];
  return { realm, service };
}

/** A registry login Deplo holds for a private image. */
export interface RegistryLogin {
  username: string;
  password: string;
}

const basicOf = (login: RegistryLogin) =>
  `Basic ${Buffer.from(`${login.username}:${login.password}`).toString("base64")}`;

async function ociToken(
  registry: string,
  repository: string,
  login?: RegistryLogin,
): Promise<string | null | "none"> {
  const probeUrl = `https://${registry}/v2/`;
  if (!(await isPublicHttpsUrl(probeUrl))) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), DEFAULT_TIMEOUT);
  let challenge: { realm: string; service?: string } | null = null;
  try {
    const probe = await fetchPublic(probeUrl, {
      headers: { "User-Agent": UA },
      signal: ctrl.signal,
      cache: "no-store",
      redirect: "manual",
    });
    if (probe.status >= 300 && probe.status < 400) return null;
    if (probe.ok) return "none";
    challenge = parseBearerChallenge(probe.headers.get("www-authenticate"));
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
  // A registry that asks for the login itself, rather than a token for it.
  if (!challenge) return login ? `basic:${basicOf(login)}` : null;
  if (!(await isPublicHttpsUrl(challenge.realm))) return null;
  const params = new URLSearchParams();
  if (challenge.service) params.set("service", challenge.service);
  params.set("scope", `repository:${repository}:pull`);
  if (login) params.set("account", login.username);
  const { body } = await fetchJson<{ token?: string; access_token?: string }>(
    `${challenge.realm}?${params.toString()}`,
    login ? { headers: { Authorization: basicOf(login) } } : undefined,
  );
  return body?.token ?? body?.access_token ?? null;
}

function ociAuthHeaders(token: string | null | "none"): Record<string, string> {
  if (token?.startsWith("basic:")) return { Authorization: token.slice(6) };
  return token && token !== "none" ? { Authorization: `Bearer ${token}` } : {};
}

export type CredentialCheck = "ok" | "rejected" | "unknown";

export async function checkRegistryCredential(
  registry: string,
  username: string,
  password: string,
): Promise<CredentialCheck> {
  const bare = registry
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const host =
    bare === DOCKER_HUB_REGISTRY || bare === "index.docker.io"
      ? "registry-1.docker.io"
      : bare;
  const probeUrl = `https://${host}/v2/`;
  if (!(await isPublicHttpsUrl(probeUrl))) return "unknown";

  const basic = {
    Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
  };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), DEFAULT_TIMEOUT);
  let probe: Response;
  try {
    probe = await fetchPublic(probeUrl, {
      headers: { "User-Agent": UA, ...basic },
      signal: ctrl.signal,
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    return "unknown";
  } finally {
    clearTimeout(t);
  }
  if (probe.ok) return "ok";
  const challenge = parseBearerChallenge(probe.headers.get("www-authenticate"));
  if (!challenge) return probe.status === 401 ? "rejected" : "unknown";
  if (!(await isPublicHttpsUrl(challenge.realm))) return "unknown";

  const params = new URLSearchParams();
  if (challenge.service) params.set("service", challenge.service);
  params.set("account", username);
  const { status } = await fetchJson(
    `${challenge.realm}?${params.toString()}`,
    { headers: basic },
  );
  if (status === 200) return "ok";
  return status === 401 || status === 403 ? "rejected" : "unknown";
}

interface OciTagsResponse {
  tags?: string[] | null;
}

async function ociTags(
  registry: string,
  repository: string,
  limit: number,
  filter?: string,
): Promise<TagSuggestion[]> {
  const token = await ociToken(registry, repository);
  const url = `https://${registry}/v2/${encodeRepoPath(repository)}/tags/list?n=200`;
  const { body } = await fetchJson<OciTagsResponse>(url, {
    headers: { Accept: "application/json", ...ociAuthHeaders(token) },
  });
  let tags = body?.tags ?? [];
  if (filter) {
    const f = filter.toLowerCase();
    tags = tags.filter((t) => t.toLowerCase().includes(f));
  }
  return tags.slice(0, limit).map((name) => ({ name }));
}

// Every tag the registry holds, page by page, never leaving the registry's own host.
export async function listAllTags(
  imageRef: string,
  maxPages = 20,
): Promise<string[]> {
  const parsed = parseImageRef(imageRef);
  if (!parsed) return [];
  const host =
    parsed.registry === DOCKER_HUB_REGISTRY
      ? "registry-1.docker.io"
      : parsed.registry;
  const token = await ociToken(host, parsed.repository);
  if (token === null) return [];
  const tags: string[] = [];
  let path: string | null =
    `/v2/${encodeRepoPath(parsed.repository)}/tags/list?n=1000`;
  for (let page = 0; path && page < maxPages; page++) {
    const res: { body: OciTagsResponse | null; link?: string | null } =
      await fetchJson<OciTagsResponse>(`https://${host}${path}`, {
        headers: { Accept: "application/json", ...ociAuthHeaders(token) },
      });
    if (!res.body) break;
    tags.push(...(res.body.tags ?? []));
    path = res.link?.match(/<(\/v2\/[^>]+)>;\s*rel="next"/)?.[1] ?? null;
  }
  return tags;
}

export async function listTags(
  imageRef: string,
  limit = 30,
  filter?: string,
): Promise<TagSuggestion[]> {
  const parsed = parseImageRef(imageRef);
  if (!parsed) return [];
  const tags =
    parsed.registry === DOCKER_HUB_REGISTRY
      ? await dockerHubTags(parsed.repository, limit, filter)
      : await ociTags(parsed.registry, parsed.repository, limit, filter);
  return tags.slice(0, limit);
}

export type ImageExistence = "exists" | "absent" | "private" | "unknown";

export interface ExistenceResult {
  status: ImageExistence;
  digest?: string;
}

export async function checkImageExists(
  imageRef: string,
): Promise<ExistenceResult> {
  const parsed = parseImageRef(imageRef);
  if (!parsed) return { status: "unknown" };

  const reference = parsed.digest ?? parsed.tag;
  const registryHost =
    parsed.registry === DOCKER_HUB_REGISTRY
      ? "registry-1.docker.io"
      : parsed.registry;

  const token = await ociToken(registryHost, parsed.repository);
  const manifestUrl = `https://${registryHost}/v2/${encodeRepoPath(
    parsed.repository,
  )}/manifests/${encodeURIComponent(reference)}`;
  if (!(await isPublicHttpsUrl(manifestUrl))) return { status: "unknown" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), DEFAULT_TIMEOUT);
  try {
    const res = await fetchPublic(manifestUrl, {
      method: "HEAD",
      headers: {
        "User-Agent": UA,
        Accept: MANIFEST_ACCEPT,
        ...ociAuthHeaders(token),
      },
      signal: ctrl.signal,
      cache: "no-store",
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) return { status: "unknown" };
    if (res.ok) {
      return {
        status: "exists",
        digest: res.headers.get("docker-content-digest") ?? undefined,
      };
    }
    if (res.status === 404) return { status: "absent" };
    if (res.status === 401 || res.status === 403) return { status: "private" };
    return { status: "unknown" };
  } catch {
    return { status: "unknown" };
  } finally {
    clearTimeout(t);
  }
}

interface ManifestDoc {
  config?: { digest?: string };
  manifests?: {
    digest?: string;
    platform?: { os?: string; architecture?: string };
  }[];
}
interface ConfigBlob {
  os?: string;
  architecture?: string;
  config?: {
    ExposedPorts?: Record<string, unknown>;
    Volumes?: Record<string, unknown>;
  };
}

const archList = (archs: unknown[]): string[] =>
  [
    ...new Set(
      archs.filter(
        (a): a is string =>
          typeof a === "string" &&
          /^[a-z0-9]{1,16}$/.test(a) &&
          a !== "unknown",
      ),
    ),
  ].sort();

/** The architectures a public image is published for, as its registry names them; empty when it does not say. */
export async function imageArchitectures(imageRef: string): Promise<string[]> {
  const parsed = parseImageRef(imageRef);
  if (!parsed) return [];
  const registryHost =
    parsed.registry === DOCKER_HUB_REGISTRY
      ? "registry-1.docker.io"
      : parsed.registry;
  const repo = encodeRepoPath(parsed.repository);
  const token = await ociToken(registryHost, parsed.repository);
  const base = `https://${registryHost}/v2/${repo}`;
  const doc = (
    await fetchJson<ManifestDoc>(
      `${base}/manifests/${encodeURIComponent(parsed.digest ?? parsed.tag)}`,
      { headers: { Accept: MANIFEST_ACCEPT, ...ociAuthHeaders(token) } },
    )
  ).body;
  if (doc?.manifests?.length)
    return archList(
      doc.manifests
        .filter((m) => m.platform?.os === "linux")
        .map((m) => m.platform?.architecture),
    );
  const digest = doc?.config?.digest;
  if (!digest) return [];
  const blob = await fetchConfigBlob(
    `${base}/blobs/${encodeURIComponent(digest)}`,
    ociAuthHeaders(token),
  );
  return blob?.os === "linux" ? archList([blob.architecture]) : [];
}

export async function imageExposedPort(
  imageRef: string,
): Promise<number | null> {
  return singleExposedPort((await imageConfig(imageRef))?.ExposedPorts);
}

/** The paths an image declares as volumes, read with the login Deplo holds for a private one; throws when unread. */
export async function imageVolumes(
  imageRef: string,
  login?: RegistryLogin,
): Promise<string[] | null> {
  if (!parseImageRef(imageRef)) return null;
  const config = await imageConfig(imageRef, login);
  if (!config) throw new Error(`could not read ${imageRef} from its registry`);
  return Object.keys(config.Volumes ?? {}).filter((p) => p.startsWith("/"));
}

// A digest never changes what it names. The manifest is still read with the caller's own login each
// time, so nobody gets here for an image they may not read.
const CONFIGS_KEPT = 200;
const configs = new Map<string, NonNullable<ConfigBlob["config"]>>();

async function imageConfig(
  imageRef: string,
  login?: RegistryLogin,
): Promise<ConfigBlob["config"] | null> {
  const parsed = parseImageRef(imageRef);
  if (!parsed) return null;
  const registryHost =
    parsed.registry === DOCKER_HUB_REGISTRY
      ? "registry-1.docker.io"
      : parsed.registry;
  const repo = encodeRepoPath(parsed.repository);
  const token = await ociToken(registryHost, parsed.repository, login);
  const headers = { Accept: MANIFEST_ACCEPT, ...ociAuthHeaders(token) };
  const at = (ref: string) =>
    `https://${registryHost}/v2/${repo}/manifests/${encodeURIComponent(ref)}`;

  let platform: string | null = null;
  let doc = (
    await fetchJson<ManifestDoc>(at(parsed.digest ?? parsed.tag), { headers })
  ).body;
  if (doc?.manifests?.length) {
    const pick =
      doc.manifests.find(
        (m) =>
          m.platform?.os === "linux" && m.platform?.architecture === "amd64",
      ) ?? doc.manifests[0];
    if (!pick?.digest) return null;
    const known = configs.get(`${registryHost}/${repo}@${pick.digest}`);
    if (known) return known;
    doc = (await fetchJson<ManifestDoc>(at(pick.digest), { headers })).body;
    platform = pick.digest;
  }
  const configDigest = doc?.config?.digest;
  if (!configDigest) return null;
  const key = `${registryHost}/${repo}@${platform ?? configDigest}`;
  const known = configs.get(key);
  if (known) return known;

  const blob = await fetchConfigBlob(
    `https://${registryHost}/v2/${repo}/blobs/${encodeURIComponent(configDigest)}`,
    ociAuthHeaders(token),
  );
  if (!blob) return null;
  if (configs.size >= CONFIGS_KEPT)
    configs.delete(configs.keys().next().value!);
  configs.set(key, blob.config ?? {});
  return blob.config ?? {};
}

const CONFIG_BLOB_MAX = 256 * 1024;

async function fetchConfigBlob(
  url: string,
  headers: Record<string, string>,
): Promise<ConfigBlob | null> {
  const once = async (
    target: string,
    withAuth: boolean,
  ): Promise<Response | null> => {
    if (!(await isPublicHttpsUrl(target))) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), DEFAULT_TIMEOUT);
    try {
      return await fetchPublic(target, {
        headers: { "User-Agent": UA, ...(withAuth ? headers : {}) },
        signal: ctrl.signal,
        cache: "no-store",
        redirect: "manual",
      });
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };

  let res = await once(url, true);
  if (res && res.status >= 300 && res.status < 400) {
    const to = res.headers.get("location");
    res = to ? await once(new URL(to, url).toString(), false) : null;
  }
  if (!res?.ok) return null;
  const text = await res.text().catch(() => "");
  if (!text || text.length > CONFIG_BLOB_MAX) return null;
  try {
    return JSON.parse(text) as ConfigBlob;
  } catch {
    return null;
  }
}

export function singleExposedPort(
  exposed: Record<string, unknown> | undefined | null,
): number | null {
  const tcp = Object.keys(exposed ?? {})
    .filter((k) => !k.includes("/") || k.endsWith("/tcp"))
    .map((k) => Number(k.split("/")[0]))
    .filter((n) => Number.isInteger(n) && n > 0 && n < 65536);
  return tcp.length === 1 ? tcp[0] : null;
}
