import "server-only";

import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";

import { tarEntries } from "../infra/tar-stream";
import { assertSafeOutboundUrl, fetchPublic } from "../outbound-url";
import { cloneHostLabel, type CloneSource } from "./clone-source";
import { ANON, GithubLimitedError, githubRequest, RAW } from "../github/limit";
import { userError } from "../i18n/user-error";

export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
export const MAX_SOURCE_BYTES = 150 * 1024 * 1024;
export const MAX_SOURCE_FILES = 5000;
const META_TIMEOUT_MS = 10_000;
const ARCHIVE_TIMEOUT_MS = 90_000;

export interface SourceFile {
  path: string;
  bytes: Buffer;
  executable: boolean;
}

export interface SourceInfo {
  ref: string;
  description: string;
}

function encoded(fullName: string): string {
  return encodeURIComponent(fullName);
}

// A GitHub address spends that budget; anything else is a plain request.
function request(
  url: string,
  init: RequestInit,
  bucket: string | null,
): Promise<Response> {
  return (
    bucket ? githubRequest(url, { ...init, bucket }) : fetchPublic(url, init)
  ).catch((e: unknown) => {
    if (e instanceof GithubLimitedError) throw e;
    throw userError("integrations.clone.unreachable", {
      host: new URL(url).host,
    });
  });
}

async function getJson<T>(
  url: string,
  headers: Record<string, string>,
  bucket: string | null = null,
): Promise<{ status: number; body: T | null }> {
  await assertSafeOutboundUrl(url, "The repository address");
  const res = await request(
    url,
    {
      headers: {
        "User-Agent": "deplo",
        Accept: "application/json",
        ...headers,
      },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
    },
    bucket,
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return { status: res.status, body: null };
  }
  return { status: res.status, body: (await res.json()) as T };
}

// The branch to copy, and a refusal for a repository that is not public.
export async function resolveSource(
  source: CloneSource,
  opts: { githubToken?: string | null; githubBucket?: string } = {},
): Promise<SourceInfo> {
  const label = cloneHostLabel(source.host);
  const missing = userError("integrations.clone.notPublic", {
    repo: source.fullName,
    provider: label,
  });
  if (source.host === "github") {
    const { status, body } = await getJson<{
      private?: boolean;
      default_branch?: string;
      description?: string | null;
    }>(
      `https://api.github.com/repos/${source.fullName}`,
      {
        Accept: "application/vnd.github+json",
        ...(opts.githubToken
          ? { Authorization: `Bearer ${opts.githubToken}` }
          : {}),
      },
      opts.githubToken ? (opts.githubBucket ?? ANON) : ANON,
    );
    if (status === 403 || status === 429)
      throw userError("integrations.clone.githubLimited");
    if (!body || body.private) throw missing;
    return {
      ref: source.ref ?? body.default_branch ?? "main",
      description: body.description ?? "",
    };
  }
  const { body } = await getJson<{
    visibility?: string;
    default_branch?: string | null;
    description?: string | null;
  }>(`https://gitlab.com/api/v4/projects/${encoded(source.fullName)}`, {});
  if (!body || (body.visibility && body.visibility !== "public")) throw missing;
  return {
    ref: source.ref ?? body.default_branch ?? "main",
    description: body.description ?? "",
  };
}

export function archiveUrl(source: CloneSource, ref: string): string {
  return source.host === "github"
    ? `https://codeload.github.com/${source.fullName}/tar.gz/${encodeURIComponent(ref)}`
    : `https://gitlab.com/api/v4/projects/${encoded(source.fullName)}/repository/archive.tar.gz?sha=${encodeURIComponent(ref)}`;
}

async function* capped(
  body: AsyncIterable<Uint8Array>,
  max: number,
  tooLarge: () => Error,
): AsyncGenerator<Uint8Array> {
  let seen = 0;
  for await (const chunk of body) {
    seen += chunk.length;
    if (seen > max) throw tooLarge();
    yield chunk;
  }
}

async function* gunzip(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  const source = Readable.from(chunks);
  const inflated = source.pipe(createGunzip());
  source.on("error", (e) => inflated.destroy(e));
  try {
    for await (const chunk of inflated) yield chunk as Uint8Array;
  } finally {
    inflated.destroy();
    source.destroy();
  }
}

// Archives wrap everything in one top folder (<repo>-<sha>/); the copy starts below it.
export function stripTopFolder(name: string): string | null {
  const slash = name.indexOf("/");
  if (slash === -1) return null;
  const path = name.slice(slash + 1).replace(/^\.\/+/, "");
  if (!path || path.endsWith("/")) return null;
  if (path.split("/").some((p) => p === ".." || p === "." || p === ".git"))
    return null;
  return path;
}

export async function filesFromTarGz(
  chunks: AsyncIterable<Uint8Array>,
): Promise<SourceFile[]> {
  const tooLarge = () =>
    userError("integrations.clone.tooLargeFiles", {
      max: MAX_SOURCE_BYTES / 1024 / 1024,
    });
  const files: SourceFile[] = [];
  let total = 0;
  for await (const entry of tarEntries(
    capped(gunzip(chunks), MAX_SOURCE_BYTES + 1024 * 1024, tooLarge),
    { read: () => true },
  )) {
    const path = stripTopFolder(entry.name);
    if (!path || !entry.bytes) continue;
    total += entry.bytes.length;
    if (total > MAX_SOURCE_BYTES) throw tooLarge();
    if (files.length >= MAX_SOURCE_FILES)
      throw userError("integrations.clone.tooManyFiles", {
        max: String(MAX_SOURCE_FILES),
      });
    files.push({
      path,
      bytes: entry.bytes,
      executable: (entry.mode & 0o111) !== 0,
    });
  }
  return files;
}

export async function readSourceFiles(
  source: CloneSource,
  ref: string,
): Promise<SourceFile[]> {
  const url = archiveUrl(source, ref);
  await assertSafeOutboundUrl(url, "The repository address");
  const host = new URL(url).host;
  const res = await request(
    url,
    {
      headers: { "User-Agent": "deplo" },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS),
    },
    source.host === "github" ? RAW : null,
  ).catch((e: unknown) => {
    if (e instanceof GithubLimitedError) throw e;
    throw userError("integrations.clone.downloadFailed", { host });
  });
  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => {});
    throw res.status === 404
      ? userError("integrations.clone.refMissing", {
          repo: source.fullName,
          ref,
        })
      : userError("integrations.clone.downloadStatus", {
          host,
          status: String(res.status),
        });
  }
  const files = await filesFromTarGz(
    capped(
      res.body as unknown as AsyncIterable<Uint8Array>,
      MAX_ARCHIVE_BYTES,
      () =>
        userError("integrations.clone.tooLargeDownload", {
          max: MAX_ARCHIVE_BYTES / 1024 / 1024,
        }),
    ),
  );
  if (files.length === 0)
    throw userError("integrations.clone.empty", { repo: source.fullName, ref });
  return files;
}
