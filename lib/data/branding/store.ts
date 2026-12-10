import "server-only";

import { eq } from "drizzle-orm";

import { LOGO_IMAGE_TYPES, MAX_LOGO_STRING_LEN } from "../../apps/logo-shared";
import { logoVersion } from "../../apps/logo-src";
import { shrinkLogo } from "../../apps/logo-shrink";
import { getCurrentUser } from "../../auth/current-user";
import {
  DEFAULT_BRAND,
  PRODUCT,
  brandReadAt,
  setCurrentBrand,
  showsPoweredBy,
  whiteLabeled,
  type BrandState,
} from "../../branding/current";
import { getDb } from "../../db/client";
import { instanceBranding } from "../../db/schema/control-plane/instance";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import { decodeLogo, type LogoImage } from "../logos";

const ROW_ID = "default";
export const BRAND_IMAGES = ["logo-light", "logo-dark", "icon"] as const;
export type BrandImage = (typeof BRAND_IMAGES)[number];

// Big enough for a wordmark on a retina login, an Apple icon and the installed app's 512 px icon.
const IMAGE_EDGE_PX = 512;
const NAME_MAX = 40;
const TEXT_MAX = 80;
const SIGNATURE_MAX = 1000;
const URL_MAX = 500;
const ADDRESS_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const DATA_URI_TYPE = /^data:(image\/[a-z0-9.+-]+);base64,/;

type Row = typeof instanceBranding.$inferSelect;

/** What every page may know, signed in or not: the login shows it before a session exists. */
export interface PublicBrand {
  name: string;
  logoLight: string | null;
  logoDark: string | null;
  icon: string | null;
  supportUrl: string | null;
  privacyUrl: string | null;
  termsUrl: string | null;
  showPoweredBy: boolean;
  docsLinks: boolean;
  whiteLabeled: boolean;
}

export interface InstanceBranding extends PublicBrand {
  customName: string | null;
  senderName: string | null;
  senderAddress: string | null;
  emailSignature: string | null;
  poweredBy: boolean;
}

export interface BrandingInput {
  name?: string | null;
  logoLight?: string | null;
  logoDark?: string | null;
  icon?: string | null;
  senderName?: string | null;
  senderAddress?: string | null;
  emailSignature?: string | null;
  supportUrl?: string | null;
  privacyUrl?: string | null;
  termsUrl?: string | null;
  poweredBy?: boolean | null;
  docsLinks?: boolean | null;
}

async function readRow(): Promise<Row | null> {
  const [row] = await getDb()
    .select()
    .from(instanceBranding)
    .where(eq(instanceBranding.id, ROW_ID))
    .limit(1);
  return row ?? null;
}

function stateOf(row: Row | null): BrandState {
  if (!row) return DEFAULT_BRAND;
  return {
    name: row.name?.trim() || PRODUCT,
    poweredBy: row.poweredBy,
    docsLinks: row.docsLinks,
    hasImage: Boolean(row.logoLight || row.logoDark || row.icon),
  };
}

const imageUrl = (kind: BrandImage, value: string | null | undefined) =>
  value ? `/api/brand/${kind}?v=${logoVersion(value)}` : null;

function publicOf(row: Row | null): PublicBrand {
  const state = stateOf(row);
  return {
    name: state.name,
    logoLight: imageUrl("logo-light", row?.logoLight),
    logoDark: imageUrl("logo-dark", row?.logoDark),
    icon: imageUrl("icon", row?.icon),
    supportUrl: row?.supportUrl ?? null,
    privacyUrl: row?.privacyUrl ?? null,
    termsUrl: row?.termsUrl ?? null,
    showPoweredBy: showsPoweredBy(state),
    docsLinks: state.docsLinks,
    whiteLabeled: whiteLabeled(state),
  };
}

/** Reads the brand and makes it the one every message and error is written with. */
export async function loadBrand(): Promise<BrandState> {
  const state = stateOf(await readRow());
  setCurrentBrand(state);
  return state;
}

// A request re-reads it at most this often, so a moved-in or restored brand shows without a restart.
const FRESH_MS = 30_000;

export async function refreshBrand(): Promise<void> {
  if (Date.now() - brandReadAt() < FRESH_MS) return;
  await loadBrand().catch(() => undefined);
}

export async function getPublicBrand(): Promise<PublicBrand> {
  const row = await readRow().catch(() => null);
  setCurrentBrand(stateOf(row));
  return publicOf(row);
}

export async function getInstanceBranding(): Promise<InstanceBranding> {
  await requireInstanceAdmin();
  return brandingOf(await readRow());
}

/** The brand as the instance settings read it; any instance admin sees it. */
export async function brandingForSettings(): Promise<InstanceBranding> {
  await requireInstanceAdmin();
  return brandingOf(await readRow());
}

function brandingOf(row: Row | null): InstanceBranding {
  return {
    ...publicOf(row),
    customName: row?.name ?? null,
    senderName: row?.senderName ?? null,
    senderAddress: row?.senderAddress ?? null,
    emailSignature: row?.emailSignature ?? null,
    poweredBy: row?.poweredBy ?? true,
  };
}

/** The sender and signature instance mail goes out with; no gate, the mailer is the caller. */
export async function brandForEmail(): Promise<{
  state: BrandState;
  senderName: string | null;
  senderAddress: string | null;
  signature: string | null;
  logo: string | null;
}> {
  const row = await readRow();
  return {
    state: stateOf(row),
    senderName: row?.senderName ?? null,
    senderAddress: row?.senderAddress ?? null,
    signature: row?.emailSignature ?? null,
    logo: imageUrl("logo-light", row?.logoLight ?? row?.logoDark),
  };
}

/** The image the public route serves, null when none is uploaded. */
export async function readBrandImage(
  kind: BrandImage,
): Promise<LogoImage | null> {
  const row = await readRow();
  const value =
    kind === "icon"
      ? row?.icon
      : kind === "logo-light"
        ? row?.logoLight
        : row?.logoDark;
  return value ? decodeLogo(value) : null;
}

function cleanText(
  value: string | null | undefined,
  max: number,
  tooLong: "nameTooLong" | "textTooLong" | "signatureTooLong",
): string | null | undefined {
  if (value === undefined) return undefined;
  const v = value?.trim() ?? "";
  if (!v) return null;
  if (v.length > max) throw userError(`instance.branding.${tooLong}`, { max });
  return v;
}

function cleanUrl(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const v = value?.trim() ?? "";
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw userError("instance.branding.badUrl", { url: v });
  }
  if (
    v.length > URL_MAX ||
    !["https:", "http:", "mailto:"].includes(url.protocol)
  )
    throw userError("instance.branding.badUrl", { url: v });
  return url.toString();
}

async function cleanImage(
  value: string | null | undefined,
): Promise<string | null | undefined> {
  if (value === undefined) return undefined;
  const v = value?.trim() ?? "";
  if (!v) return null;
  const type = DATA_URI_TYPE.exec(v)?.[1];
  if (
    v.length > MAX_LOGO_STRING_LEN ||
    !type ||
    !(LOGO_IMAGE_TYPES as readonly string[]).includes(type) ||
    !decodeLogo(v)
  )
    throw userError("instance.branding.imageUnsupported");
  return shrinkLogo(v, IMAGE_EDGE_PX);
}

export async function updateInstanceBranding(
  input: BrandingInput,
): Promise<InstanceBranding> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  const senderAddress = cleanText(input.senderAddress, TEXT_MAX, "textTooLong");
  if (senderAddress && !ADDRESS_RE.test(senderAddress))
    throw userError("instance.branding.badAddress", { address: senderAddress });
  const set = Object.fromEntries(
    Object.entries({
      name: cleanText(input.name, NAME_MAX, "nameTooLong"),
      logoLight: await cleanImage(input.logoLight),
      logoDark: await cleanImage(input.logoDark),
      icon: await cleanImage(input.icon),
      senderName: cleanText(input.senderName, TEXT_MAX, "textTooLong"),
      senderAddress,
      emailSignature: cleanText(
        input.emailSignature,
        SIGNATURE_MAX,
        "signatureTooLong",
      ),
      supportUrl: cleanUrl(input.supportUrl),
      privacyUrl: cleanUrl(input.privacyUrl),
      termsUrl: cleanUrl(input.termsUrl),
      poweredBy: input.poweredBy ?? undefined,
      docsLinks: input.docsLinks ?? undefined,
    }).filter(([, v]) => v !== undefined),
  ) as Partial<Row>;
  const updatedAt = nowIso();
  const [row] = await getDb()
    .insert(instanceBranding)
    .values({ id: ROW_ID, ...set, updatedAt })
    .onConflictDoUpdate({
      target: instanceBranding.id,
      set: { ...set, updatedAt },
    })
    .returning();
  const state = stateOf(row ?? null);
  setCurrentBrand(state);
  // The passkey name and the TOTP issuer are read when Better Auth is built.
  const { resetAuth } = await import("../../auth/better-auth");
  resetAuth();
  await recordActivity(
    "instance",
    activityText("instance.branding"),
    user.name,
    null,
    teamId,
  );
  return brandingOf(row ?? null);
}
