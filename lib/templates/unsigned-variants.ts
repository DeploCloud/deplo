/** The only App Store variants installed without a signed release (ADR-0057). It only shrinks: a new app is signed first. */
export const UNSIGNED_VARIANTS: ReadonlySet<string> = new Set([
  "checkcle/default",
  "cloakbrowser/default",
  "effectcraft/default",
  "file-browser/default",
  "filmcraft/default",
  "flowise/default",
  "lightcraft/default",
  "llama-swap/default",
  "microbin/default",
  "openspeedtest/default",
  "pdfcraft/default",
  "pocketbase/default",
  "redlib/default",
  "thingsboard/default",
  "versity-gateway/default",
  "zincsearch/default",
]);
