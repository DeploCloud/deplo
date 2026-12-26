// Names Traefik still resolves by DNS on every tenant network - a claimed `deplo` collects its cookies.
export const RESERVED_SHARED_NETWORK_NAMES = new Set([
  "deplo",
  "postgres",
  "traefik",
  "deplo-traefik",
  "deplo-suspended",
  "deplo-socket-proxy",
  "docker-socket-proxy",
]);

export function isReservedSharedName(name: string): boolean {
  return RESERVED_SHARED_NETWORK_NAMES.has(name.trim().toLowerCase());
}
