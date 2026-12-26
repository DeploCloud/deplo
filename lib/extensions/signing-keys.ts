import "server-only";

import { checkPackage, type CheckResult } from "@deplocloud/sdk/package";

import { DEPLO_DEV_BUILD, DEPLO_VERSION } from "../version";

export type Signer = "production" | "development";

/** DeploCloud's public key, PEM: null until the operator makes the pair. */
export const PRODUCTION_KEY: string | null = null;

let productionKey: string | null = PRODUCTION_KEY;
let devBuild = DEPLO_DEV_BUILD;

export function __setSigningForTest(
  over: { productionKey?: string | null; devBuild?: boolean } = {},
): void {
  productionKey = over.productionKey ?? PRODUCTION_KEY;
  devBuild = over.devBuild ?? DEPLO_DEV_BUILD;
}

/** Whether this build trusts who signed an installation: a development signature only in a development build. */
export const trustedSigner = (s: string | null): s is Signer =>
  s === "production" || (s === "development" && devBuild);

/** The install checks on the profile's package, which must be signed by a key this build trusts. */
export function checkProfilePackage(
  zip: Uint8Array,
  devKey: string | null,
  deploVersion: string | null = DEPLO_VERSION,
):
  | { checked: CheckResult & { ok: true }; signedBy: Signer }
  | { error: string } {
  let error = "this build has no key to check it with";
  const keys: [Signer, string | null][] = [
    ["production", productionKey],
    ["development", devKey],
  ];
  for (const [signedBy, publicKey] of keys) {
    if (!publicKey || !trustedSigner(signedBy)) continue;
    const checked = checkPackage(zip, { deploVersion, publicKey });
    if (checked.ok && checked.verified) return { checked, signedBy };
    error = checked.ok ? "it is not signed" : checked.message;
  }
  return { error };
}
