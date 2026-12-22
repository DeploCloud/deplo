import type { ID } from "./identity";

export type DomainStatus =
  "valid" | "cloudflare" | "pending" | "misconfigured" | "error";

export type DomainEntrypoint = "websecure" | "web";

export type CertProvider = "letsencrypt" | "cloudflare" | "none" | "custom";

export interface Domain {
  id: ID;
  appId: ID;
  name: string;
  status: DomainStatus;
  primary: boolean;
  redirectTo: string | null;
  ssl: boolean;
  source?: "auto" | "custom" | "redirect";
  port?: number | null;
  entrypoint?: DomainEntrypoint;
  certProvider?: CertProvider;
  importedFrom?: string | null;
  middlewares?: string[];
  securityHeaders?: boolean;
  corsOrigins?: string[];
  pathPrefix?: string;
  stripPrefix?: boolean;
  service?: string;
  proxied?: boolean;
  tunnel?: boolean;
  /** When Deplo last rewrote its DNS record: resolvers may serve the old one for up to 5 minutes after. */
  recordSwitchedAt?: string | null;
  createdAt: string;
}

export interface BasicAuthUser {
  id: ID;
  appId: ID;
  username: string;
  passwordEnc: string;
  imported?: boolean;
  createdByUserId: ID | null;
  createdByExtension?: string | null;
  updatedByUserId: ID | null;
  updatedByExtension?: string | null;
  createdAt: string;
  updatedAt: string;
}
