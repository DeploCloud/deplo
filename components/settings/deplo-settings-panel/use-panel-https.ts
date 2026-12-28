"use client";

import * as React from "react";

import { gqlAction } from "@/lib/graphql-client";

export type PanelHttps = {
  domain: string | null;
  fallbackDomain: string | null;
  enabled: boolean;
  certificateTrusted: boolean | null;
  unavailable: string | null;
};

const PANEL_HTTPS_FIELDS =
  "domain fallbackDomain enabled certificateTrusted unavailable";

/** Null until the server answered. */
export function usePanelHttps(): PanelHttps | null {
  const [cert, setCert] = React.useState<PanelHttps | null>(null);
  React.useEffect(() => {
    void gqlAction<{ panelHttps: PanelHttps }>(
      `mutation PanelHttps { panelHttps { ${PANEL_HTTPS_FIELDS} } }`,
    ).then((res) => {
      if (res.ok) setCert(res.data?.panelHttps ?? null);
    });
  }, []);
  return cert;
}

export type HttpsProblem = "unencrypted" | "untrusted";

export function httpsProblem(cert: PanelHttps | null): HttpsProblem | null {
  if (!cert || cert.unavailable) return null;
  if (!cert.enabled) return "unencrypted";
  return cert.certificateTrusted === false ? "untrusted" : null;
}
