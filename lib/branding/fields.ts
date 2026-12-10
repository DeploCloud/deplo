// The brand's field rules, shared by the Branding tab (to mark a field) and the store (to refuse it).
export const BRAND_LIMITS = { name: 40, text: 80, signature: 1000, url: 500 };

const ADDRESS_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const URL_PROTOCOLS = ["https:", "http:", "mailto:"];

export const isBrandAddress = (v: string) => ADDRESS_RE.test(v);

export function isBrandUrl(v: string): boolean {
  if (v.length > BRAND_LIMITS.url) return false;
  try {
    return URL_PROTOCOLS.includes(new URL(v).protocol);
  } catch {
    return false;
  }
}

export type BrandTextField =
  | "name"
  | "supportUrl"
  | "privacyUrl"
  | "termsUrl"
  | "senderName"
  | "senderAddress"
  | "emailSignature";

export type BrandProblem =
  | { key: "nameTooLong" | "textTooLong" | "signatureTooLong"; max: number }
  | { key: "badUrl"; url: string }
  | { key: "badAddress"; address: string };

/** What is wrong with each text field, as the store would refuse it; an empty field is fine. */
export function brandingProblems(
  d: Record<BrandTextField, string>,
): Partial<Record<BrandTextField, BrandProblem>> {
  const out: Partial<Record<BrandTextField, BrandProblem>> = {};
  const v = (k: BrandTextField) => d[k].trim();
  if (v("name").length > BRAND_LIMITS.name)
    out.name = { key: "nameTooLong", max: BRAND_LIMITS.name };
  for (const k of ["supportUrl", "privacyUrl", "termsUrl"] as const)
    if (v(k) && !isBrandUrl(v(k))) out[k] = { key: "badUrl", url: v(k) };
  if (v("senderName").length > BRAND_LIMITS.text)
    out.senderName = { key: "textTooLong", max: BRAND_LIMITS.text };
  if (v("senderAddress").length > BRAND_LIMITS.text)
    out.senderAddress = { key: "textTooLong", max: BRAND_LIMITS.text };
  else if (v("senderAddress") && !isBrandAddress(v("senderAddress")))
    out.senderAddress = { key: "badAddress", address: v("senderAddress") };
  if (v("emailSignature").length > BRAND_LIMITS.signature)
    out.emailSignature = {
      key: "signatureTooLong",
      max: BRAND_LIMITS.signature,
    };
  return out;
}
