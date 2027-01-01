import "server-only";

import { checkPackage, type CheckResult } from "@deplocloud/sdk/package";

import { PRODUCTION_KEY } from "./production-key";
import { DEPLO_DEV_BUILD } from "../version";

export type Signer = "production" | "development";

let productionKey: string | null = PRODUCTION_KEY;
let devBuild = DEPLO_DEV_BUILD;

export function __setSigningForTest(
  over: { productionKey?: string | null; devBuild?: boolean } = {},
): void {
  productionKey = over.productionKey ?? PRODUCTION_KEY;
  devBuild = over.devBuild ?? DEPLO_DEV_BUILD;
}

/** Whether this build trusts who signed an installation. */
// shortcut: "development" is only on test builds from before the extension had its own releases; drop it once none is left.
export const trustedSigner = (s: string | null): s is Signer =>
  s === "production" || (s === "development" && devBuild);

/** The install checks on the profile's package, which must be signed with DeploCloud's key; whoever installs it checks `compat`. */
export function checkProfilePackage(
  zip: Uint8Array,
):
  { checked: CheckResult & { ok: true } } | { error: string; newer?: boolean } {
  if (!productionKey)
    return { error: "this build has no key to check it with" };
  const checked = checkPackage(zip, {
    deploVersion: null,
    publicKey: productionKey,
  });
  // Files come before the manifest: one that only fails here asks for something this build has never heard of.
  if (!checked.ok)
    return { error: checked.message, newer: checked.check === "manifest" };
  return checked.verified ? { checked } : { error: "it is not signed" };
}
