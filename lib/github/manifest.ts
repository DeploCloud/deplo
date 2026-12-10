import "server-only";

import { randomBytes } from "node:crypto";

import { signState, verifyState } from "@/lib/crypto";
import { githubManifestAccess } from "@/lib/git/provider-access";
import { ANON, githubRequest } from "./limit";
import { safeReturnPath } from "@/lib/utils";
import { userError } from "../i18n/user-error";
import { brandName } from "../branding/current";

export interface AppManifest {
  name: string;
  url: string;
  hook_attributes: { url: string; active: boolean };
  redirect_url: string;
  callback_urls: string[];
  setup_url: string;
  setup_on_update: boolean;
  public: boolean;
  default_permissions: Record<string, string>;
  default_events: string[];
}

export function manifestCreateUrl(org?: string | null): string {
  return org && org.trim()
    ? `https://github.com/organizations/${encodeURIComponent(
        org.trim(),
      )}/settings/apps/new`
    : "https://github.com/settings/apps/new";
}

export function buildManifest(publicUrl: string): AppManifest {
  const base = publicUrl.replace(/\/+$/, "");
  const suffix = randomBytes(3).toString("hex");
  const access = githubManifestAccess();
  return {
    // GitHub caps an App's name at 34 characters, and the suffix keeps it unique there.
    name: `${brandName().slice(0, 27).trim()} ${suffix}`,
    url: base,
    hook_attributes: { url: `${base}/api/github/webhook`, active: true },
    redirect_url: `${base}/api/github/callback`,
    callback_urls: [`${base}/api/github/callback`],
    setup_url: `${base}/api/github/setup`,
    setup_on_update: true,
    public: false,
    default_permissions: access.permissions,
    default_events: access.events,
  };
}

export interface ManifestConversion {
  id: number;
  slug: string;
  name: string;
  client_id: string;
  client_secret: string;
  webhook_secret: string | null;
  pem: string;
  html_url: string;
}

export async function exchangeManifestCode(
  code: string,
): Promise<ManifestConversion> {
  const res = await githubRequest(
    `https://api.github.com/app-manifests/${encodeURIComponent(
      code,
    )}/conversions`,
    {
      bucket: ANON,
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Deplo",
      },
    },
  );
  if (!res.ok) {
    throw userError("integrations.github.manifestFailed", {
      status: String(res.status),
    });
  }
  return (await res.json()) as ManifestConversion;
}

export function signConnectState(
  userId: string,
  returnTo?: string | null,
): string {
  const back = safeReturnPath(returnTo);
  return signState(back ? `github:${userId}:${back}` : `github:${userId}`);
}

export function readConnectState(
  token: string | null | undefined,
  userId: string,
): { returnTo: string | null } | null {
  const data = verifyState(token ?? undefined);
  if (!data) return null;
  const prefix = `github:${userId}`;
  if (data === prefix) return { returnTo: null };
  if (!data.startsWith(`${prefix}:`)) return null;
  return { returnTo: safeReturnPath(data.slice(prefix.length + 1)) };
}
