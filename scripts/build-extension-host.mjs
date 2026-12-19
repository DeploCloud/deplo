import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));

// The Extension Host's child, as one file with quickjs.wasm beside it: the image has no tsx.
await build({
  absWorkingDir: root,
  entryPoints: ["lib/extensions/host/vm-process.ts"],
  outfile: "dist/extension-host.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "info",
});
mkdirSync(`${root}dist`, { recursive: true });
copyFileSync(
  createRequire(import.meta.url).resolve("quickjs-wasi/quickjs.wasm"),
  `${root}dist/quickjs.wasm`,
);
