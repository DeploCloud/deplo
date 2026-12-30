/** The only App Store variants installed without a signed release (ADR-0057). It only shrinks: a new app is signed first. */
export const UNSIGNED_VARIANTS: ReadonlySet<string> = new Set([
  "cloakbrowser/default",
  "effectcraft/default",
  "filmcraft/default",
  "lightcraft/default",
  "llama-swap/default",
  "openspeedtest/default",
  "pdfcraft/default",
  "redlib/default",
  "thingsboard/default",
  "versity-gateway/default",
]);
