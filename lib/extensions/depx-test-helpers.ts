import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dirname, "../../node_modules/.bin/deplo-ext");

export const UPTIME = {
  schemaVersion: 1,
  slug: "uptime",
  name: "Uptime",
  description: "Checks that apps answer.",
  version: "1.0.0",
  author: { name: "Acme Labs", url: "https://acme.example" },
  license: "MIT",
  compat: { apiVersion: "v1", deploMin: "0.1.0", deploMax: null },
  permissions: ["apps.list", "storage.write"],
  worker: { entry: "worker/index.mjs", runtime: "quickjs" },
};

/** A .depx built by the SDK's own `deplo-ext pack`, with a worker and the manifest given. */
export function packDepx(over: Partial<typeof UPTIME> = {}): Buffer {
  const m = { ...UPTIME, ...over };
  const dir = mkdtempSync(join(tmpdir(), "depx-"));
  try {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
    mkdirSync(join(dir, "worker"));
    writeFileSync(join(dir, "worker/index.mjs"), "export default {};\n");
    execFileSync(CLI, ["pack"], { cwd: dir, stdio: "pipe" });
    return readFileSync(join(dir, `${m.slug}-${m.version}.depx`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
