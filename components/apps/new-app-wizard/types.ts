import type { ComposeFacts } from "@/lib/deploy/compose-lint/facts";
import type { LogoAccent } from "@/lib/templates/logo-color";
import type { TemplateInput } from "@/lib/templates/schema";

export interface WizardServer {
  id: string;
  name: string;
  type: "localhost" | "remote";
  isDeploHost: boolean;
}

export interface WizardBuildServer {
  id: string;
  name: string;
  hostArch: string;
  buildOnly: boolean;
  isDeploHost: boolean;
}

export type CreateAppVariables = Record<string, unknown> & {
  folderId: string | null;
  projectId: string | null;
  environmentId: string | null;
  renameClashes?: boolean;
};

export interface WizardTemplate {
  id: string;
  name: string;
  variantName?: string;
  description: string;
  alerts: {
    type: "info" | "warning" | "destructive";
    message: string;
    link?: string;
  }[];
  logo: string | null;
  veil?: LogoAccent;
  compose: string;
  store?: { templateSlug: string; variantSlug: string; release: number };
  /** Read on the server: the wizard has no YAML parser. */
  facts?: ComposeFacts;
  env: { key: string; value: string }[];
  expose: { service: string; port: number; path?: string } | null;
  exposes: { service: string; port: number; host?: string; path?: string }[];
  autoDomain: string | null;
  mounts: { filePath: string; content: string }[];
  inputs?: TemplateInput[];
  imported?: boolean;
}

export interface WizardPlacement {
  label: string;
  folderId?: string | null;
  projectId?: string | null;
  environmentId?: string | null;
}

export type Step = "source" | "details" | "configure";

export interface WizardCloneDestination {
  key: string;
  provider: string;
  providerLabel: string;
  installationId: string | null;
  connectionId: string | null;
  ownerId: string;
  login: string;
  avatarUrl: string;
  personal: boolean;
  needs: "github-sign-in" | "github-permissions" | null;
  settingsUrl: string | null;
}

// A Deploy button's project: Deplo copies it into a new repository of the team's, then builds that.
export interface WizardClone {
  host: "github" | "gitlab";
  hostLabel: string;
  fullName: string;
  ref: string | null;
  composeFile: string | null;
  repoParam: string | null;
  composeParam: string | null;
  suggestedName: string;
  destinations: WizardCloneDestination[];
  unreachable: string[];
  signIn: "denied" | "error" | null;
}
