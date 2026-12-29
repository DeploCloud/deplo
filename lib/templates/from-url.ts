import "server-only";

import { isValidLogoValue, MAX_LOGO_BYTES } from "../apps/logo-shared";
import {
  composeLimitIssue,
  loadComposeDoc,
  MAX_COMPOSE_BYTES,
  servicesOf,
} from "../deploy/compose-lint/document";
import { GithubLimitedError, githubRequest, RAW } from "../github/limit";
import { readBytesCapped } from "../http/body-cap";
import { UserError, userError } from "../i18n/user-error";
import { assertSafeOutboundUrl, fetchPublic } from "../outbound-url";
import { messageOf } from "../utils";

// https://deplo.build/docs/guides/deploy/deploy-button
const MAX_TOML_BYTES = 64 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

interface ComposeFromUrl {
  compose: string;
  config: string;
  logo: string | null;
  name: string;
  origin: string;
}

export function rawComposeUrl(input: string): string {
  const url = new URL(input);
  const blob = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
  if (url.hostname === "github.com" && blob)
    return `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}`;
  url.pathname = url.pathname.replace("/-/blob/", "/-/raw/");
  return url.toString();
}

// Assumes a one-segment ref (main, v1.2.0, a commit), which is what a pinned link carries.
export function composeOrigin(input: string): { label: string; name: string } {
  const url = new URL(rawComposeUrl(input));
  const parts = url.pathname.split("/").filter(Boolean);
  const github = url.hostname === "raw.githubusercontent.com";
  const dash = parts.indexOf("-");
  const [repo, file] = github
    ? [parts.slice(0, 2), parts.slice(3)]
    : dash > 0
      ? [parts.slice(0, dash), parts.slice(dash + 3)]
      : [parts.slice(0, -1), parts.slice(-1)];
  const host = github ? "github.com" : url.hostname;
  // The catalogue layout is <template>/default/: that variant folder says nothing about the app.
  const folder =
    file
      .slice(0, -1)
      .filter((part) => part !== "default")
      .at(-1) ?? repo.at(-1);
  return { label: [host, ...repo].join("/"), name: folder ?? host };
}

// null = nothing at that address (404/410); every other failure throws a readable message.
async function fetchFile(
  url: string,
  max: number,
  signal: AbortSignal,
): Promise<Buffer | null> {
  const file = new URL(url).pathname.split("/").at(-1) || url;
  let target = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const host = new URL(target).host;
    await assertSafeOutboundUrl(target, host);
    const failed = () =>
      userError(
        signal.aborted
          ? "deploy.compose.linkTimeout"
          : "deploy.compose.linkUnreachable",
        { host },
      );
    const init = { signal, cache: "no-store", redirect: "manual" } as const;
    let res: Response;
    try {
      res =
        new URL(target).hostname === "raw.githubusercontent.com"
          ? await githubRequest(target, { ...init, bucket: RAW })
          : await fetchPublic(target, init);
    } catch (e) {
      if (e instanceof GithubLimitedError) throw e;
      throw failed();
    }
    const to =
      res.status >= 300 && res.status < 400 && res.headers.get("location");
    if (to || !res.ok) await res.body?.cancel().catch(() => {});
    if (to) {
      target = new URL(to, target).toString();
      continue;
    }
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok)
      throw userError("deploy.compose.linkStatus", {
        host,
        status: String(res.status),
        file,
      });
    const bytes = await readBytesCapped(res, max).catch(() => {
      throw failed();
    });
    if (!bytes)
      throw userError("deploy.compose.linkTooLarge", {
        file,
        max: Math.round(max / 1024),
      });
    return bytes;
  }
  throw userError("deploy.compose.linkRedirects", { file });
}

async function siblingLogo(
  base: string,
  signal: AbortSignal,
): Promise<string | null> {
  const kinds = [
    ["logo.png", "image/png", (b: Buffer) => b.subarray(0, 4).equals(PNG)],
    ["logo.svg", "image/svg+xml", (b: Buffer) => /<svg[\s>]/.test(String(b))],
  ] as const;
  for (const [file, type, looksRight] of kinds) {
    const bytes = await fetchFile(
      new URL(file, base).toString(),
      MAX_LOGO_BYTES,
      signal,
    ).catch(() => null);
    if (!bytes?.length || !looksRight(bytes)) continue;
    const uri = `data:${type};base64,${bytes.toString("base64")}`;
    if (isValidLogoValue(uri)) return uri;
  }
  return null;
}

export async function loadComposeFromUrl(
  input: string,
): Promise<({ ok: true } & ComposeFromUrl) | { ok: false; error: string }> {
  let url: string;
  try {
    url = rawComposeUrl(input);
  } catch {
    return {
      ok: false,
      error: userError("domains.address.invalidUrl", { label: input })
        .localized,
    };
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const [composeBytes, configBytes, logo] = await Promise.all([
      fetchFile(url, MAX_COMPOSE_BYTES, signal),
      fetchFile(
        new URL("template.toml", url).toString(),
        MAX_TOML_BYTES,
        signal,
      ),
      siblingLogo(url, signal),
    ]);
    if (!composeBytes)
      throw userError("deploy.compose.linkMissing", {
        host: new URL(url).host,
      });
    const compose = composeBytes.toString("utf8");
    const limit = composeLimitIssue(compose);
    if (limit) throw userError(`deploy.compose.${limit}`);
    const services = servicesOf(compose);
    if (!services) throw userError("deploy.compose.linkNoServices");
    const built = Object.entries(services).find(
      ([, s]) => s && typeof s === "object" && "build" in s && !("image" in s),
    );
    if (built)
      throw userError("deploy.compose.linkBuilds", { service: built[0] });
    const named = loadComposeDoc<{ name?: unknown }>(compose)?.name;
    const origin = composeOrigin(url);
    return {
      ok: true,
      compose,
      config: configBytes?.toString("utf8") ?? "",
      logo,
      name: typeof named === "string" && named.trim() ? named : origin.name,
      origin: origin.label,
    };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.localized };
    return { ok: false, error: messageOf(e) };
  }
}
