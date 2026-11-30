"use client";

import * as React from "react";

import { gqlAction } from "@/lib/graphql-client";

export type HostnameCertificate = {
  subject: string;
  domains: string[];
  notAfter: string;
  expiresInDays: number;
};

const LOOKS_LIKE_HOST = /^([a-z0-9-_]+\.)+[a-z]{2,}$/i;

/** The uploaded certificate this name would be served with; undefined while it is being asked. */
export function useHostnameCertificate(
  hostname: string,
): HostnameCertificate | null | undefined {
  const host = hostname.trim().toLowerCase();
  const [found, setFound] = React.useState<{
    host: string;
    cert: HostnameCertificate | null;
  } | null>(null);

  React.useEffect(() => {
    if (!LOOKS_LIKE_HOST.test(host)) return;
    let live = true;
    const timer = setTimeout(async () => {
      const res = await gqlAction<{
        certificateForHostname: HostnameCertificate | null;
      }>(
        `query HostnameCertificate($name: String!) {
          certificateForHostname(name: $name) { subject domains notAfter expiresInDays }
        }`,
        { name: host },
      );
      if (live)
        setFound({
          host,
          cert: res.ok ? (res.data?.certificateForHostname ?? null) : null,
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [host]);

  if (!LOOKS_LIKE_HOST.test(host)) return null;
  return found?.host === host ? found.cert : undefined;
}
