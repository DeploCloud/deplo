import type { ExtensionPageLink } from "@/lib/data/extension-pages";

/** A page's address in the panel, with the app a slot opened it for. */
export const pageHref = (page: ExtensionPageLink, appId?: string) =>
  appId ? `${page.href}?app=${encodeURIComponent(appId)}` : page.href;
