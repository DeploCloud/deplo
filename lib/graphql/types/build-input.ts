import { normalizeBuildMethod } from "@/lib/frameworks";
import { userError } from "../../i18n/user-error";

const SETTING_KEYS = [
  "dockerfilePath",
  "dockerContextPath",
  "dockerBuildStage",
  "composeFile",
  "staticSinglePageApp",
];

const FRESH = {
  includeFilesOutsideRoot: true,
  skipUnchangedDeployments: false,
  buildCache: true,
  runtimeVersion: "",
};

export function remapBuildInput(build: unknown): Record<string, unknown> {
  const { settings, rootDir, outputDir, buildMethod, ...rest } = (build ??
    {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...rest };
  if (buildMethod != null) Object.assign(out, methodInput(buildMethod));
  // Keys of a retired builder (railpackVersion, nixpacksPublishDirectory) are dropped, not stored.
  if (settings != null && typeof settings === "object")
    out.methodSettings = Object.fromEntries(
      Object.entries(settings).filter(([k]) => SETTING_KEYS.includes(k)),
    );
  // These columns hold no null: it puts back what a new App has.
  for (const [key, fresh] of Object.entries(FRESH))
    if (out[key] === null) out[key] = fresh;
  if (out.port === null) delete out.port;
  if (rootDir !== undefined) out.rootDirectory = rootDir ?? "./";
  if (outputDir !== undefined) out.outputDirectory = outputDir;
  return out;
}

function methodInput(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string" && raw.trim().toLowerCase() === "auto")
    return { methodAuto: true };
  const method = normalizeBuildMethod(typeof raw === "string" ? raw : null);
  if (!method)
    throw userError("api.buildMethodUnknown", { method: String(raw) });
  return { buildMethod: method, methodAuto: false };
}
