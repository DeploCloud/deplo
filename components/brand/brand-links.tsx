"use client";

import { useTranslations } from "next-intl";

import { useBrand } from "./brand-provider";

// The instance's own support, privacy and terms pages, each only when it is set.
export function BrandLinks({ className }: { className?: string }) {
  const t = useTranslations("shell.brandLinks");
  const { supportUrl, privacyUrl, termsUrl } = useBrand();
  const links = [
    ["support", supportUrl],
    ["privacy", privacyUrl],
    ["terms", termsUrl],
  ] as const;
  return links.map(([key, href]) =>
    href ? (
      <a
        key={key}
        href={href}
        target="_blank"
        rel="noreferrer"
        className={className}
      >
        {t(key)}
      </a>
    ) : null,
  );
}
