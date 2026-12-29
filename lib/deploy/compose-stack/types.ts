import type { TraefikLabel } from "../traefik-overrides";
import "server-only";

import type { ResourceLimits, VolumeMount } from "../../types/container";
import type { PortBinding } from "./port-binding";

export interface ComposeDomainRoute {
  name: string;
  service: string | null;
  port: number | null;
  entrypoint?: string;
  tls?: boolean;
  certResolver?: string;
  middlewares?: string[];
  securityHeaders?: boolean;
  corsOrigins?: string[];
  pathPrefix: string;
  stripPrefix: boolean;
  redirectTo?: string;
}

export interface ComposeStackInput {
  allowTraefikLabels?: boolean;
  traefikLabels?: TraefikLabel[];
  /** Hosting: a name that belongs to another App or team stops the render. */
  ownNamesOnly?: boolean;
  compose: string;
  name: string;
  deployKey: string;
  stripPublishedPorts?: boolean;
  appId: string;
  trackingId?: string;
  domainRoutes: ComposeDomainRoute[];
  filesDir?: string;
  basicAuthUsers?: string;
  envKeys?: string[];
  resources?: ResourceLimits | null;
  volumes?: VolumeMount[] | null;
  network: string;
  /** The server's Docker Engine version, which decides the healthcheck keys it can take. */
  dockerVersion?: string;
  // The server's agent says Hello `deploy.probe`: a routed service's port probe is its binary, not the image's shell.
  agentProbe?: boolean;
  onWarn?: (message: string) => void;
  takenNames?: readonly string[];
  /** The App's switch: a routed service with replicas keeps each visitor on one of them. */
  stickySessions?: boolean;
  // Absent, ports are rendered as written.
  portBinding?: PortBinding;
}

export type App = Record<string, unknown>;

export type ComposeDoc = {
  services?: Record<string, App>;
  networks?: Record<string, unknown>;
  version?: unknown;
  [k: string]: unknown;
};
