import {
  PRODUCT,
  showsPoweredBy,
  whiteLabeled,
  type BrandState,
  type PublicBrand,
} from "@/lib/branding/current";
import type { InstanceBranding } from "@/lib/data/branding/store";
import { renderInstanceEmail } from "@/lib/notify/instance-email";

export interface BrandingDraft {
  name: string;
  logoLight: string | null;
  logoDark: string | null;
  icon: string | null;
  supportUrl: string;
  privacyUrl: string;
  termsUrl: string;
  senderName: string;
  senderAddress: string;
  emailSignature: string;
  poweredBy: boolean;
  docsLinks: boolean;
}

export function draftOf(b: InstanceBranding): BrandingDraft {
  return {
    name: b.customName ?? "",
    logoLight: b.logoLight,
    logoDark: b.logoDark,
    icon: b.icon,
    supportUrl: b.supportUrl ?? "",
    privacyUrl: b.privacyUrl ?? "",
    termsUrl: b.termsUrl ?? "",
    senderName: b.senderName ?? "",
    senderAddress: b.senderAddress ?? "",
    emailSignature: b.emailSignature ?? "",
    poweredBy: b.poweredBy,
    docsLinks: b.docsLinks,
  };
}

/** The fields that changed since the last save: only those go to the server. */
export function brandingChanges(
  saved: BrandingDraft,
  next: BrandingDraft,
): Partial<BrandingDraft> {
  return Object.fromEntries(
    Object.entries(next).filter(
      ([k, v]) => v !== saved[k as keyof BrandingDraft],
    ),
  );
}

// The same rules the store applies once it is saved.
export function draftState(d: BrandingDraft): BrandState {
  return {
    name: d.name.trim() || PRODUCT,
    poweredBy: d.poweredBy,
    docsLinks: d.docsLinks,
    hasImage: Boolean(d.logoLight || d.logoDark || d.icon),
  };
}

/** The brand every page would show once the draft is saved. */
export function previewBrand(d: BrandingDraft): PublicBrand {
  const state = draftState(d);
  return {
    name: state.name,
    logoLight: d.logoLight,
    logoDark: d.logoDark,
    icon: d.icon,
    supportUrl: d.supportUrl.trim() || null,
    privacyUrl: d.privacyUrl.trim() || null,
    termsUrl: d.termsUrl.trim() || null,
    showPoweredBy: showsPoweredBy(state),
    docsLinks: state.docsLinks,
    whiteLabeled: whiteLabeled(state),
  };
}

export interface EmailCopy {
  subject: string;
  body: string;
  poweredBy: string;
}

/** The instance's test email as the mailer would write it with the draft; `{brand}` is filled here. */
export function previewEmail(d: BrandingDraft, copy: EmailCopy) {
  const state = draftState(d);
  const fill = (s: string) => s.replaceAll("{brand}", state.name);
  const mail = renderInstanceEmail(
    { to: "", subject: fill(copy.subject), text: fill(copy.body) },
    {
      state,
      signature: d.emailSignature.trim() || null,
      logo: d.logoLight ?? d.logoDark,
      poweredBy: copy.poweredBy,
    },
  );
  return { subject: mail.subject, html: mail.html ?? "" };
}
