"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { BrandMark } from "@/components/brand/brand-logo";
import { previewEmail, type BrandingDraft, type EmailCopy } from "../draft";

const BLANK = "<!doctype html><html><body></body></html>";

// Marks the mail's own parts for the dots; with "Powered by" off its dot waits under the card.
function mark(doc: Document) {
  const card = doc.querySelector("body > div");
  card?.firstElementChild?.setAttribute("data-brand-spot", "logo");
  const last = card?.lastElementChild;
  last?.setAttribute("data-brand-spot", "signature");
  // No signature yet: its dot waits under the message, where one would go.
  if (last?.tagName === "P") {
    last.setAttribute("data-brand-side", "bottom");
    last.setAttribute("data-brand-whole", "");
  }
  const footer = doc.querySelector("body > p");
  const powered = footer ?? card;
  powered?.setAttribute("data-brand-spot", "powered-by");
  if (!footer) {
    powered?.setAttribute("data-brand-side", "bottom");
    powered?.setAttribute("data-brand-whole", "");
  }
}

/** The instance's test email as a mail app would show it, written live from the draft. */
export function EmailPreview({
  draft,
  copy,
  to,
}: {
  draft: BrandingDraft;
  copy: EmailCopy;
  to: string;
}) {
  const t = useTranslations("platform.branding.editor");
  const mail = previewEmail(draft, copy);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = React.useState(false);

  // Rewritten in place rather than reloaded, so typing never flashes a blank page.
  React.useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!loaded || !doc) return;
    const next = new DOMParser().parseFromString(mail.html, "text/html");
    doc.replaceChild(
      doc.importNode(next.documentElement, true),
      doc.documentElement,
    );
    mark(doc);
  }, [loaded, mail.html]);

  const name = draft.senderName.trim();
  const address = draft.senderAddress.trim();
  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-5 px-6 pt-10">
        <h1 className="text-xl font-semibold text-balance">{mail.subject}</h1>
        <div className="flex items-center gap-3">
          <BrandMark size={36} className="rounded-full" />
          <div className="min-w-0 text-sm">
            <p data-brand-spot="sender" className="w-fit max-w-full truncate">
              {address && name ? (
                <>
                  <span className="font-medium">{name} </span>
                  <span className="text-muted-foreground">{`<${address}>`}</span>
                </>
              ) : address ? (
                <span className="font-medium">{address}</span>
              ) : (
                <span className="text-muted-foreground">{t("noAddress")}</span>
              )}
            </p>
            <p className="truncate text-muted-foreground">
              {t("to")}: {to}
            </p>
          </div>
        </div>
        <iframe
          ref={frame}
          title={mail.subject}
          sandbox="allow-same-origin"
          srcDoc={BLANK}
          onLoad={() => setLoaded(true)}
          className="min-h-0 w-full flex-1 rounded-t-xl border-0 bg-[#f4f4f5]"
        />
      </div>
    </div>
  );
}
