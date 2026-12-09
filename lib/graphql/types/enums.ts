import { builder } from "../builder";
import { ALL_CAPABILITIES } from "@/lib/types/identity";

export const MemberRankEnum = builder.enumType("MemberRank", {
  description: "A member's rank in a team: only `owner` outranks.",
  values: ["owner", "member", "viewer"] as const,
});

export const LocaleEnum = builder.enumType("Locale", {
  description: "A language the panel speaks. `pt_BR` is Brazilian Portuguese.",
  values: {
    en: { value: "en" },
    it: { value: "it" },
    es: { value: "es" },
    de: { value: "de" },
    fr: { value: "fr" },
    pt_BR: { value: "pt-BR" },
  } as const,
});

export const CapabilityEnum = builder.enumType("Capability", {
  values: ALL_CAPABILITIES,
});

export const AppStatusEnum = builder.enumType("AppStatus", {
  values: [
    "active",
    "building",
    "error",
    "queued",
    "idle",
    "starting",
    "stopping",
    "restoring",
  ] as const,
});

export const DeploySourceEnum = builder.enumType("DeploySource", {
  values: {
    GITHUB: { value: "github" },
    GIT: { value: "git" },
    DOCKER_IMAGE: { value: "docker-image" },
    UPLOAD: { value: "upload" },
    COMPOSE: { value: "compose" },
  } as const,
});

export const DeploymentStatusEnum = builder.enumType("DeploymentStatus", {
  values: ["queued", "building", "ready", "error", "canceled"] as const,
});

export const DeploymentEnvironmentEnum = builder.enumType(
  "DeploymentEnvironment",
  { values: ["production", "preview"] as const },
);

export const CommitSignatureEnum = builder.enumType("CommitSignature", {
  values: ["verified", "unverified"] as const,
});

export const EnvTargetEnum = builder.enumType("EnvTarget", {
  values: ["production", "preview"] as const,
});

export const DatabaseTypeEnum = builder.enumType("DatabaseType", {
  values: [
    "postgres",
    "mysql",
    "mariadb",
    "mongodb",
    "redis",
    "clickhouse",
  ] as const,
});

export const DomainStatusEnum = builder.enumType("DomainStatus", {
  description: "A custom domain's DNS verification state.",
  values: {
    valid: {
      value: "valid",
      description:
        "An A record resolves straight to this app's server: confirmed, and routed.",
    },
    cloudflare: {
      value: "cloudflare",
      description:
        "Proxied through Cloudflare's orange-cloud. UNVERIFIED - treat as an " +
        "open question, not a success. The host resolves to Cloudflare's " +
        "anycast IPs, which are shared by every proxied domain on the internet " +
        "and mask the origin, so public DNS can show only that the domain is " +
        "proxied, never whether Cloudflare forwards it to this app's server " +
        "or to somebody else's. The domain is routed regardless (it must be, " +
        "or a correct setup could never work), but nothing has been confirmed.",
    },
    pending: {
      value: "pending",
      description:
        "No A record resolves yet - the normal state of a record just created. Re-checked automatically.",
    },
    misconfigured: {
      value: "misconfigured",
      description:
        "Resolves to an address that is neither this app's server nor a " +
        "Cloudflare edge. Not routed, unless `Domain.proxied` says another " +
        "proxy answers for it.",
    },
    error: {
      value: "error",
      description: "A check failed unexpectedly (reserved).",
    },
  } as const,
});

export const S3ProviderEnum = builder.enumType("S3Provider", {
  values: {
    AWS: { value: "aws" },
    CLOUDFLARE_R2: { value: "cloudflare-r2" },
    BACKBLAZE_B2: { value: "backblaze-b2" },
    MINIO: { value: "minio" },
    DIGITALOCEAN: { value: "digitalocean" },
    WASABI: { value: "wasabi" },
    OTHER: { value: "other" },
  } as const,
});

export const RegistryTypeEnum = builder.enumType("RegistryType", {
  values: ["ghcr", "dockerhub", "gitlab", "generic"] as const,
});

export const GitProviderKindEnum = builder.enumType("GitProviderKind", {
  values: ["github", "gitlab", "bitbucket", "gitea", "git"] as const,
});

export const GitTriggerEnum = builder.enumType("GitTrigger", {
  description: "Deploy on a push to the branch, or on a new tag.",
  values: ["push", "tag"] as const,
});

export const BuildMethodChoiceEnum = builder.enumType("BuildMethodChoice", {
  description:
    "auto picks on every deploy: the Dockerfile, else the compose file, else Railpack.",
  values: ["auto", "railpack", "dockerfile", "compose"] as const,
});

export const ServerRoleEnum = builder.enumType("ServerRole", {
  values: ["everything", "build", "storage", "import"] as const,
});

export const WorkloadKindEnum = builder.enumType("WorkloadKind", {
  description: "An App or a managed database.",
  values: ["app", "database"] as const,
});

export const EnvironmentKindEnum = builder.enumType("EnvironmentKind", {
  values: ["development", "preview", "production", "custom"] as const,
});
