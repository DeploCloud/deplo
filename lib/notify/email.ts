import "server-only";

import { isIP } from "node:net";
import { addressLabel, assertSafeOutboundHost } from "../outbound-url";
import { userError } from "../i18n/user-error";

const SMTP_TIMEOUT_MS = 10_000;

export type EmailConfig =
  | {
      provider: "smtp";
      host: string;
      port: number;
      user: string;
      password: string;
      from: string;
    }
  | { provider: "resend"; apiKey: string; from: string };

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export function smtpSecure(port: number): boolean {
  return port === 465;
}

export async function sendEmail(
  cfg: EmailConfig,
  msg: EmailMessage,
  signal?: AbortSignal,
): Promise<void> {
  if (cfg.provider === "resend") {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        ...(msg.html ? { html: msg.html } : {}),
      }),
      signal,
    });
    if (!res.ok) throw await resendError(res);
    return;
  }

  // Without this, SMTP is the one channel that can dial the control plane's own network.
  const address = await assertSafeOutboundHost(
    cfg.host,
    addressLabel("smtpHost"),
  );
  const name = cfg.host.trim();
  const { createTransport } = await import("nodemailer");
  try {
    await createTransport({
      // The vetted address, not the name: nodemailer would resolve it again and could get another answer.
      host: address,
      servername: isIP(name) ? undefined : name,
      port: cfg.port,
      secure: smtpSecure(cfg.port),
      auth: cfg.user ? { user: cfg.user, pass: cfg.password } : undefined,
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    }).sendMail({
      from: cfg.from,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      ...(msg.html ? { html: msg.html } : {}),
    });
  } catch (e) {
    throw e instanceof Error
      ? new Error(e.message)
      : userError("integrations.notifications.smtpRefused");
  }
}

async function resendError(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { message?: string; name?: string };
    if (body.message) return new Error(body.message);
  } catch {}
  return userError("integrations.notifications.returned", {
    service: "Resend",
    status: String(res.status),
  });
}
