import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { getCurrentUser, actorName } from "../../auth/current-user";
import { decryptSecretOrThrow, encryptSecret } from "../../crypto";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { assertSafeOutboundHost } from "../../outbound-url";
import { publicBaseUrl } from "../../public-url";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { sendEmail, type EmailConfig } from "../../notify/email";
import { renderInstanceEmail } from "../../notify/instance-email";
import { emailLocale, notifyText } from "../../notify/text";
import { PRODUCT } from "../../branding/current";
import { brandForEmail } from "../branding/store";
import { recordActivity } from "../activity";
import { SETTINGS_ID } from "./settings-store";

export type InstanceEmailProvider = "smtp" | "resend";

/** How the instance's own mail leaves; the password or API key is write-only. */
export interface InstanceEmail {
  provider: InstanceEmailProvider | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  secretSet: boolean;
}

export interface InstanceEmailInput {
  provider: InstanceEmailProvider | null;
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpUser?: string | null;
  // Absent or empty keeps the stored one.
  secret?: string | null;
}

async function readRow() {
  const [row] = await getDb()
    .select({
      provider: instanceSettings.emailProvider,
      smtpHost: instanceSettings.emailSmtpHost,
      smtpPort: instanceSettings.emailSmtpPort,
      smtpUser: instanceSettings.emailSmtpUser,
      secretEnc: instanceSettings.emailSecretEnc,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID));
  return row ?? null;
}

const asProvider = (v: string | null | undefined) =>
  v === "smtp" || v === "resend" ? v : null;

function dtoOf(row: Awaited<ReturnType<typeof readRow>>): InstanceEmail {
  return {
    provider: asProvider(row?.provider),
    smtpHost: row?.smtpHost ?? null,
    smtpPort: row?.smtpPort ?? null,
    smtpUser: row?.smtpUser ?? null,
    secretSet: !!row?.secretEnc,
  };
}

export async function getInstanceEmail(): Promise<InstanceEmail> {
  await requireInstanceAdmin();
  return dtoOf(await readRow());
}

export async function updateInstanceEmail(
  input: InstanceEmailInput,
): Promise<InstanceEmail> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  const prev = await readRow();
  const provider = asProvider(input.provider);
  const smtp = provider === "smtp";
  const host = smtp ? input.smtpHost?.trim() || null : null;
  const port = smtp ? (input.smtpPort ?? 587) : null;
  if (smtp && !host) throw userError("instance.email.hostMissing");
  if (port != null && (!Number.isInteger(port) || port < 1 || port > 65535))
    throw userError("instance.email.portInvalid");
  if (host) await assertSafeOutboundHost(host, "SMTP host");
  const fresh = input.secret?.trim() || null;
  // A key kept across a new provider or host would be sent somewhere it was never meant for.
  const moved =
    provider !== asProvider(prev?.provider) || host !== prev?.smtpHost;
  const secretEnc = !provider
    ? null
    : fresh
      ? encryptSecret(fresh)
      : moved
        ? null
        : (prev?.secretEnc ?? null);
  if (provider === "resend" && !secretEnc)
    throw userError("instance.email.keyMissing");
  const set = {
    emailProvider: provider,
    emailSmtpHost: host,
    emailSmtpPort: port,
    emailSmtpUser: smtp ? input.smtpUser?.trim() || null : null,
    emailSecretEnc: secretEnc,
    updatedAt: nowIso(),
  };
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, ...set })
    .onConflictDoUpdate({ target: instanceSettings.id, set });
  await recordActivity(
    "instance",
    provider
      ? activityText("instance.email", {
          provider: provider === "smtp" ? "SMTP" : "Resend",
        })
      : activityText("instance.emailOff"),
    actor,
    null,
    teamId,
  );
  return dtoOf(await readRow());
}

async function instanceEmailConfig(): Promise<EmailConfig> {
  const [row, brand] = await Promise.all([readRow(), brandForEmail()]);
  const provider = asProvider(row?.provider);
  if (!provider) throw userError("instance.email.off");
  if (!brand.senderAddress) throw userError("instance.email.senderMissing");
  const from = brand.senderName
    ? `"${brand.senderName.replace(/"/g, "")}" <${brand.senderAddress}>`
    : brand.senderAddress;
  const secret = row?.secretEnc
    ? decryptSecretOrThrow(row.secretEnc, "The instance's email password")
    : "";
  return provider === "resend"
    ? { provider, apiKey: secret, from }
    : {
        provider,
        host: row!.smtpHost!,
        port: row!.smtpPort ?? 587,
        user: row!.smtpUser ?? "",
        password: secret,
        from,
      };
}

/** Ungated: whether the instance can send email at all, never how. */
export async function instanceEmailReady(): Promise<boolean> {
  const [row, brand] = await Promise.all([readRow(), brandForEmail()]);
  return asProvider(row?.provider) !== null && Boolean(brand.senderAddress);
}

/** Sends one message from the instance, in its brand; extensions and future mail go through here. */
export async function sendInstanceEmail(msg: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const [config, brand, locale] = await Promise.all([
    instanceEmailConfig(),
    brandForEmail(),
    emailLocale(msg.to),
  ]);
  const base = publicBaseUrl();
  await sendEmail(
    config,
    renderInstanceEmail(msg, {
      state: brand.state,
      signature: brand.signature,
      logo: brand.logo && base ? `${base}${brand.logo}` : null,
      poweredBy: notifyText(locale, "instanceEmail.poweredBy", {
        product: PRODUCT,
      }),
    }),
    AbortSignal.timeout(15_000),
  );
}

export async function sendInstanceTestEmail(): Promise<string> {
  await requireInstanceAdmin();
  const user = (await getCurrentUser())!;
  if (!user.email) throw userError("instance.email.noAddress");
  const locale = await emailLocale(user.email);
  await sendInstanceEmail({
    to: user.email,
    subject: notifyText(locale, "instanceEmail.test.subject"),
    text: notifyText(locale, "instanceEmail.test.body"),
  });
  return user.email;
}
