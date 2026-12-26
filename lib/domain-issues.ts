import { isReservedSharedName } from "./deploy/compose-lint/reserved-names";
import type { Domain } from "./types/domain";

// Why a compose domain reaches nothing; its words live in domains.routing.
export type DomainRoutingIssue = {
  key: "noContainer" | "reserved" | "missing";
  service: string;
};

export function domainRoutingWarning(
  domain: Pick<Domain, "service">,
  isCompose: boolean,
  services: string[],
): DomainRoutingIssue | null {
  if (!isCompose) return null;
  const service = (domain.service ?? "").trim();
  if (!service) return { key: "noContainer", service };
  if (isReservedSharedName(service)) return { key: "reserved", service };
  if (services.length > 0 && !services.includes(service))
    return { key: "missing", service };
  return null;
}
