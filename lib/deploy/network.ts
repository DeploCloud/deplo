export const INFRA_NETWORK = "deplo";

export const PLATFORM_NETWORKS = [
  INFRA_NETWORK,
  "deplo-internal",
  "deplo-socket",
] as const;

// ADR-0028: an Environment owns a network, and this module is the only place the name is derived.
export function appNetwork(a: {
  environmentId?: string | null;
  teamId: string;
}): string {
  return a.environmentId
    ? `deplo-env-${a.environmentId}`
    : `deplo-team-${a.teamId}`;
}

export function previewNetwork(deployKey: string): string {
  return `deplo-preview-${deployKey}`;
}

export function isPreviewNetwork(name: string): boolean {
  return name.startsWith("deplo-preview-");
}

export function isTenantNetwork(name: string): boolean {
  return (
    name.startsWith("deplo-env-") ||
    name.startsWith("deplo-team-") ||
    name.startsWith("deplo-preview-")
  );
}

/** Exactly a name a tenant's network can have, which a stack's own (`<stack>_<key>`) must never take. */
export function isTenantNetworkName(name: string): boolean {
  return (
    /^deplo-(team-team|env-environ)_/.test(name) ||
    /^deplo-preview-.+__pr-\d+$/.test(name)
  );
}

// With one of these a stack's own network can be named like a tenant's.
export const NETWORK_SLUG = /^(team|env|preview)(-|$)/;

export function deployNetwork(
  a: { environmentId?: string | null; teamId: string },
  previewDeployKey?: string | null,
): string {
  return previewDeployKey ? previewNetwork(previewDeployKey) : appNetwork(a);
}

export function explainNetworkError(message: string): string {
  if (
    // Docker worded this differently across versions, and the hosts that hit the ceiling are old.
    !/predefined address pools|non-overlapping ipv4 address pool|could not find an available/i.test(
      message,
    )
  )
    return message;
  return (
    `${message}\n\nThis server has run out of Docker networks (the default is about ` +
    `31). Set "default-address-pools" in /etc/docker/daemon.json and restart Docker, ` +
    `or remove unused networks from Servers -> Cleanup.`
  );
}
