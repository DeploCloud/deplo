import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));

// The Extension Host's child, as one file with its QuickJS files beside it: the image has no tsx.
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
const { resolve } = createRequire(import.meta.url);
for (const file of ["quickjs.wasm", "crypto.so", "encoding.so"])
  copyFileSync(resolve(`quickjs-wasi/${file}`), `${root}dist/${file}`);
