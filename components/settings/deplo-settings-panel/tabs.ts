export const TABS = ["general", "updates", "migrations", "advanced"] as const;
export type TabId = (typeof TABS)[number];

// Experiments and About were tabs once: their old links land where each went.
const MOVED: Record<string, TabId> = {
  experiments: "advanced",
  about: "general",
};

export function tabOf(requested: string | null): TabId {
  if ((TABS as readonly string[]).includes(requested ?? ""))
    return requested as TabId;
  return MOVED[requested ?? ""] ?? "general";
}

export function aboutOpen(params: { get(key: string): string | null }) {
  return params.get("view") === "about" || params.get("tab") === "about";
}
