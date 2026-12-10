import type { BrandTextField } from "@/lib/branding/fields";
import type { DocsTopic } from "@/lib/docs";
import type { BrandingDraft } from "../draft";

export type Surface = "panel" | "signIn" | "email";
export type SpotId =
  "tab" | "logo" | "links" | "poweredBy" | "sender" | "signature";
export type Side = "right" | "left" | "top" | "bottom";

// What each surface lets you edit, in reading order; the phone lists the same rows.
export const SPOTS: Record<Surface, { id: SpotId; side: Side }[]> = {
  panel: [
    { id: "tab", side: "right" },
    { id: "logo", side: "right" },
    { id: "links", side: "left" },
    { id: "poweredBy", side: "right" },
  ],
  signIn: [
    { id: "tab", side: "right" },
    { id: "logo", side: "right" },
    { id: "links", side: "top" },
    { id: "poweredBy", side: "right" },
  ],
  email: [
    { id: "sender", side: "right" },
    { id: "logo", side: "right" },
    { id: "signature", side: "right" },
    { id: "poweredBy", side: "right" },
  ],
};

export const SPOT_FIELDS: Record<SpotId, (keyof BrandingDraft)[]> = {
  tab: ["name", "icon"],
  logo: ["logoLight", "logoDark"],
  links: ["supportUrl", "privacyUrl", "termsUrl", "docsLinks"],
  poweredBy: ["poweredBy"],
  sender: ["senderName", "senderAddress"],
  signature: ["emailSignature"],
};

export const SPOT_DOCS: Record<SpotId, DocsTopic> = {
  tab: "branding.overview",
  logo: "branding.overview",
  links: "branding.overview",
  poweredBy: "branding.hide",
  sender: "branding.email",
  signature: "branding.email",
};

export const DEFAULT_DRAFT: BrandingDraft = {
  name: "",
  logoLight: null,
  logoDark: null,
  icon: null,
  supportUrl: "",
  privacyUrl: "",
  termsUrl: "",
  senderName: "",
  senderAddress: "",
  emailSignature: "",
  poweredBy: true,
  docsLinks: true,
};

/** The draft with one spot's fields back at the product's default. */
export function resetSpot(d: BrandingDraft, spot: SpotId): BrandingDraft {
  const out = { ...d };
  for (const k of SPOT_FIELDS[spot])
    (out as Record<string, unknown>)[k] = DEFAULT_DRAFT[k];
  return out;
}

export function spotIsDefault(d: BrandingDraft, spot: SpotId): boolean {
  return SPOT_FIELDS[spot].every((k) => d[k] === DEFAULT_DRAFT[k]);
}

/** The first spot, on any surface, whose fields would not save. */
export function firstProblem(
  problems: Partial<Record<BrandTextField, unknown>>,
): { surface: Surface; spot: SpotId } | null {
  for (const surface of Object.keys(SPOTS) as Surface[])
    for (const { id } of SPOTS[surface])
      if (SPOT_FIELDS[id].some((k) => k in problems))
        return { surface, spot: id };
  return null;
}

export const DOT = 16;
const GAP = 12;
const EDGE = 6;

type Box = { left: number; top: number; right: number; bottom: number };

/** The dot's centre beside its target, kept inside the stage. */
export function dotCenter(
  r: Box,
  side: Side,
  stage: { width: number; height: number },
): { x: number; y: number } {
  const off = GAP + DOT / 2;
  const midX = (r.left + r.right) / 2;
  const midY = (r.top + r.bottom) / 2;
  const at = {
    right: { x: r.right + off, y: midY },
    left: { x: r.left - off, y: midY },
    top: { x: midX, y: r.top - off },
    bottom: { x: midX, y: r.bottom + off },
  }[side];
  const clamp = (v: number, max: number) =>
    Math.min(Math.max(v, DOT / 2 + EDGE), max - DOT / 2 - EDGE);
  return { x: clamp(at.x, stage.width), y: clamp(at.y, stage.height) };
}
