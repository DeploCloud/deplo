import { readinessText } from "./messages";
import type {
  ReadinessCheck,
  ReadinessProbe,
  ReadinessReport,
  ReadinessVerdict,
} from "./types";

export function readinessVerdict(
  checks: ReadinessCheck[],
  opts: { provisioning: boolean },
): ReadinessVerdict {
  if (checks.some((c) => c.severity === "fail")) return "not_ready";
  if (opts.provisioning) return "provisioning";
  if (checks.some((c) => c.severity === "warn")) return "degraded";
  return "ready";
}

function readinessSummary(
  verdict: ReadinessVerdict,
  checks: ReadinessCheck[],
): string {
  const fails = checks.filter((c) => c.severity === "fail").length;
  const warns = checks.filter((c) => c.severity === "warn").length;
  const skips = checks.filter((c) => c.severity === "skip").length;
  const passes = checks.filter((c) => c.severity === "pass").length;
  switch (verdict) {
    case "provisioning":
      return readinessText("summary.provisioning");
    case "not_ready":
      return readinessText("summary.notReady", { count: fails });
    case "degraded":
      return readinessText("summary.degraded", { count: warns });
    case "ready":
      return skips === 0
        ? readinessText("summary.ready")
        : readinessText("summary.readySkipped", { passes, skips });
  }
}

export function report(
  probe: ReadinessProbe,
  checks: ReadinessCheck[],
  opts: { provisioning: boolean },
): ReadinessReport {
  const verdict = readinessVerdict(checks, opts);
  return {
    serverId: probe.server.id,
    serverName: probe.server.name,
    checkedAt: probe.observedAt,
    verdict,
    summary: readinessSummary(verdict, checks),
    checks,
  };
}
