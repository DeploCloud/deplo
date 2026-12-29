import type { LintDiagnostic } from "./diagnostics";
import { lintCompose } from "./lint";
import {
  composeRouteCandidates,
  composeServiceNames,
  type ComposeRouteCandidate,
} from "./routing";

export interface ComposeFacts {
  services: string[];
  routes: ComposeRouteCandidate[];
  diagnostics: LintDiagnostic[];
}

/** All the new-app wizard asks of a compose file: read once, where the YAML parser already is. */
export function composeFacts(compose: string, brand?: string): ComposeFacts {
  return {
    services: composeServiceNames(compose),
    routes: composeRouteCandidates(compose),
    diagnostics: lintCompose(compose, brand),
  };
}
