import { composeServiceReplicas } from "../replicas";
import "server-only";

import { join } from "node:path";
import yaml from "../../yaml";
import { parseMountPropagation } from "../../apps/volume-model";
import type { MountPropagation } from "../../types/container";
import { dataDir } from "../../data-dir";
import { RESOURCE_COMPOSE_KEYS } from "../resources";
import { portIsOn } from "../compose-stack/port-binding";
import { AGENT_PROBE_DIR, runsAgentProbe } from "../port-probe";

export function readStackImageFromYaml(
  stackYaml: string,
  service: string,
): string | null {
  try {
    const doc = yaml.load(stackYaml) as {
      services?: Record<string, { image?: unknown }>;
    } | null;
    const svc = doc?.services?.[service];
    return typeof svc?.image === "string" ? svc.image : null;
  } catch {
    return null;
  }
}

export function readStackEnvFromYaml(
  stackYaml: string,
  service: string,
): Record<string, string> | null {
  try {
    const doc = yaml.load(stackYaml) as {
      services?: Record<string, { environment?: unknown }>;
    } | null;
    const env = doc?.services?.[service]?.environment;
    if (env && typeof env === "object" && !Array.isArray(env)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(env as Record<string, unknown>)) {
        out[k] = String(v);
      }
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

export type StackVolume = {
  type?: "named" | "app" | "host";
  name: string;
  projectPath?: string;
  hostPath?: string;
  mountPath: string;
  readOnly?: boolean;
  propagation?: MountPropagation;
};

export function readStackVolumesFromYaml(
  stackYaml: string,
  service: string,
): StackVolume[] {
  try {
    return parseStackVolumes(stackYaml, service);
  } catch {
    return [];
  }
}

export function parseStackPorts(yamlText: string, service: string): string[] {
  try {
    const doc = yaml.load(yamlText) as {
      services?: Record<string, { ports?: unknown }>;
    } | null;
    const list = doc?.services?.[service]?.ports;
    return Array.isArray(list)
      ? list
          .filter((p): p is string | number => typeof p !== "object")
          .map(String)
      : [];
  } catch {
    return [];
  }
}

const servicesOf = (yamlText: string) =>
  Object.values(
    (
      yaml.load(yamlText) as {
        services?: Record<string, Record<string, unknown> | null>;
      } | null
    )?.services ?? {},
  );

/** Whether the stack publishes a port on that address; one that cannot be read may. */
export function stackPublishesOn(yamlText: string, address: string): boolean {
  try {
    return servicesOf(yamlText).some(
      (s) =>
        Array.isArray(s?.ports) && s.ports.some((p) => portIsOn(p, address)),
    );
  } catch {
    return true;
  }
}

const STAYS_STOPPED = /^(|no|none|false|unless-stopped|on-failure(:\d+)?)$/;

/** Whether Docker may start a stopped service again by itself, as `restart: always` does when its daemon restarts. */
export function stackComesBackAlone(yamlText: string): boolean {
  try {
    return servicesOf(yamlText).some((s) => {
      const deploy = s?.deploy as {
        restart_policy?: { condition?: unknown } | null;
      } | null;
      // Compose reads `deploy.restart_policy` over `restart`, and its `any` as `always`.
      const policy = deploy?.restart_policy
        ? (deploy.restart_policy.condition ?? "any")
        : (s?.restart ?? "");
      return !STAYS_STOPPED.test(String(policy));
    });
  } catch {
    return true;
  }
}

/** Whether a service of the stack runs the agent's port probe, which a re-render must keep. */
export function stackRunsAgentProbe(yamlText: string): boolean {
  try {
    const doc = yaml.load(yamlText) as {
      services?: Record<string, { healthcheck?: unknown }>;
    } | null;
    return Object.values(doc?.services ?? {}).some((svc) =>
      runsAgentProbe(svc?.healthcheck),
    );
  } catch {
    return false;
  }
}

export function parseStackHealthCheck(
  yamlText: string,
  service: string,
): Record<string, unknown> | null {
  try {
    const doc = yaml.load(yamlText) as {
      services?: Record<string, { healthcheck?: unknown }>;
    } | null;
    const hc = doc?.services?.[service]?.healthcheck;
    return hc && typeof hc === "object" && !Array.isArray(hc)
      ? (hc as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseStackResources(
  yamlText: string,
  service: string,
): Record<string, unknown> | null {
  try {
    const doc = yaml.load(yamlText) as {
      services?: Record<string, Record<string, unknown>>;
    } | null;
    const svc = doc?.services?.[service];
    if (!svc || typeof svc !== "object") return null;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(svc))
      if ((RESOURCE_COMPOSE_KEYS as readonly string[]).includes(key))
        out[key] = svc[key];
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

export function parseStackReplicas(yamlText: string, service: string): number {
  try {
    const doc = yaml.load(yamlText) as {
      services?: Record<string, unknown>;
    } | null;
    return composeServiceReplicas(doc?.services?.[service]);
  } catch {
    return 1;
  }
}

export function parseStackVolumes(
  yamlText: string,
  service: string,
): StackVolume[] {
  const doc = yaml.load(yamlText) as {
    services?: Record<string, { volumes?: unknown }>;
    volumes?: Record<string, { name?: string } | null>;
  } | null;
  const list = doc?.services?.[service]?.volumes;
  if (!Array.isArray(list)) return [];
  const filesRoot = join(dataDir(), "stacks", "files") + "/";
  return list.flatMap((e) => {
    if (typeof e !== "string") return [];
    const [source, mountPath, flag] = e.split(":");
    // The agent's port probe is Deplo's, rendered again with its health check, never the App's storage.
    if (!source || !mountPath || mountPath === AGENT_PROBE_DIR) return [];
    const opts = (flag ?? "").split(",");
    const readOnly = opts.includes("ro");
    const propagation = parseMountPropagation(opts);
    const prop = propagation ? { propagation } : {};
    if (source.startsWith(filesRoot)) {
      const afterRoot = source.slice(filesRoot.length);
      const slash = afterRoot.indexOf("/");
      const projectPath = slash >= 0 ? afterRoot.slice(slash + 1) : "";
      if (projectPath) {
        return [
          { type: "app" as const, name: "", projectPath, mountPath, readOnly },
        ];
      }
    }
    if (source.startsWith("/")) {
      return [
        {
          type: "host" as const,
          name: "",
          hostPath: source,
          mountPath,
          readOnly,
          ...prop,
        },
      ];
    }
    // A one-letter name has its volume's own as its key: see volumeKey.
    const name =
      doc?.volumes?.[source]?.name === source ? source.slice(-1) : source;
    return [{ name, mountPath, readOnly }];
  });
}
