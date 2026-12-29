import type { ExtensionPageLink } from "@/lib/data/extensions/pages";

/** What a slot is about, as its function receives it and its page finds it. */
export interface SlotTarget {
  appId?: string;
  deploymentId?: string;
  databaseId?: string;
}

const PARAMS = {
  app: "appId",
  deployment: "deploymentId",
  database: "databaseId",
} as const satisfies Record<string, keyof SlotTarget>;

/** A page's address in the panel, with what a slot opened it for. */
export function pageHref(page: ExtensionPageLink, target: SlotTarget = {}) {
  const query = new URLSearchParams(
    Object.entries(PARAMS).flatMap(([name, key]) =>
      target[key] ? [[name, target[key]]] : [],
    ),
  ).toString();
  return query ? `${page.href}?${query}` : page.href;
}

/** The target such an address names. */
export const targetOf = (
  params: Record<string, string | string[] | undefined>,
): SlotTarget =>
  Object.fromEntries(
    Object.entries(PARAMS).flatMap(([name, key]) => {
      const value = params[name];
      return typeof value === "string" ? [[key, value]] : [];
    }),
  );

/** Where an extension's pages are inside one app: in its menu, or in its settings. */
export const appPagesAt =
  (app: string, area: "app" | "settings", extension: string) =>
  ({ path }: { path: string }) =>
    `/apps/${app}${area === "settings" ? "/settings" : ""}/extensions/${extension}${path === "/" ? "" : path}`;
