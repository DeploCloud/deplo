// A process on the host, such as a panel run there, is reached from a container through Docker's host gateway.
export const HOST_GATEWAY_ALIAS = "host.docker.internal";
export const HOST_GATEWAY_ENTRY = `${HOST_GATEWAY_ALIAS}:host-gateway`;

/** Whether `target` is a process on the host, which a container reaches only by the gateway name. */
export function throughHostGateway(target: string | null | undefined): boolean {
  try {
    return new URL(target ?? "").hostname === HOST_GATEWAY_ALIAS;
  } catch {
    return false;
  }
}
