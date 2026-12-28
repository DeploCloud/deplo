import "server-only";

import { showsPoweredBy, type BrandState } from "../branding/current";
import type { EmailMessage } from "./email";

export interface EmailBrand {
  state: BrandState;
  signature: string | null;
  // Absolute: a mail client has no panel to resolve a path against.
  logo: string | null;
  poweredBy: string;
}

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

// Not every mail client makes a bare address clickable. Runs on escaped text.
const linked = (s: string) =>
  s.replace(
    /https?:\/\/(?:&amp;|[^\s<&])*(?:&amp;|[^\s<&.,;:!?)])/g,
    (url) => `<a href="${url}">${url}</a>`,
  );

const paragraphs = (s: string) =>
  s
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 16px">${linked(escape(p)).replace(/\n/g, "<br>")}</p>`,
    )
    .join("");

/** One message in the instance's own voice: its logo on top, its signature below, "Powered by" last while on. */
export function renderInstanceEmail(
  msg: { to: string; subject: string; text: string },
  brand: EmailBrand,
): EmailMessage {
  const footer = showsPoweredBy(brand.state) ? brand.poweredBy : null;
  const text =
    msg.text +
    (brand.signature ? `\n\n-- \n${brand.signature}` : "") +
    (footer ? `\n\n${footer} - https://deplo.build` : "");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;color:#18181b">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px">
${brand.logo ? `<img src="${escape(brand.logo)}" alt="${escape(brand.state.name)}" style="display:block;max-height:40px;max-width:200px;margin:0 0 24px">` : `<p style="margin:0 0 24px;font-weight:600">${escape(brand.state.name)}</p>`}
${paragraphs(msg.text)}
${brand.signature ? `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e4e4e7;color:#52525b">${paragraphs(brand.signature)}</div>` : ""}
</div>
${footer ? `<p style="text-align:center;margin:16px 0 0;font-size:12px;color:#71717a"><a href="https://deplo.build" style="color:inherit">${escape(footer)}</a></p>` : ""}
</body></html>`;
  return { to: msg.to, subject: msg.subject, text, html };
}
