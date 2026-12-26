import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPackage, signPackage } from "@deplocloud/sdk/package";
import { PRODUCTION_KEY } from "../lib/extensions/production-key.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = path.join(root, "extensions/hosting");
const cli = path.join(root, "node_modules/@deplocloud/sdk/dist/cli/index.js");

// The private half stays in this process: a development key lives for one build.
function developmentKey(out) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(
    path.join(out, "hosting.dev.pem"),
    publicKey.export({ type: "spki", format: "pem" }),
  );
  return privateKey;
}

/** Writes the signed hosting extension into `out`, which it empties first and always leaves there. */
export function buildHostingPackage({
  out,
  keyFile,
  devBuild = false,
  required = false,
  productionKey = PRODUCTION_KEY,
}) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // A secret nobody has set is mounted as an empty file.
  const given = existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "";
  if (!given && !devBuild) {
    const message = "no signing key: Deplo ships without the hosting extension";
    if (required) throw new Error(`${message}, and REQUIRE_HOSTING_PACKAGE=1`);
    console.warn(message);
    return;
  }

  const { version } = JSON.parse(
    readFileSync(path.join(source, "manifest.json"), "utf8"),
  );
  for (const command of ["build", "pack"])
    execFileSync(process.execPath, [cli, command], {
      cwd: source,
      stdio: "inherit",
    });
  const packed = path.join(source, `hosting-${version}.depx`);
  const zip = readFileSync(packed);
  rmSync(packed);
  const signed = signPackage(zip, given || developmentKey(out));
  if (given) {
    const checked =
      productionKey &&
      checkPackage(signed, { deploVersion: null, publicKey: productionKey });
    if (!checked || !checked.ok || !checked.verified)
      throw new Error(
        "the signing key is not the pair of PRODUCTION_KEY: no Deplo would accept this package",
      );
  }
  writeFileSync(path.join(out, "hosting.depx"), signed);
  console.log(
    `hosting ${version}: ${signed.length} bytes, signed with the ${given ? "production" : "development"} key`,
  );
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url))
  buildHostingPackage({
    out: path.join(root, "dist/extensions"),
    keyFile: "/run/secrets/extension_signing_key",
    devBuild: process.env.DEPLO_DEV_BUILD === "1",
    required: process.env.REQUIRE_HOSTING_PACKAGE === "1",
  });
