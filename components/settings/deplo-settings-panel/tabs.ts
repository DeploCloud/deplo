export const TABS = [
  "updates",
  "general",
  "branding",
  "migrations",
  "extensions",
] as const;
export type TabId = (typeof TABS)[number];

// Experiments, About and Advanced were tabs once: their old links land where each went.
const MOVED: Record<string, TabId> = {
  experiments: "general",
  about: "general",
  advanced: "general",
};

// Extensions exists only while experimental features are on; its link then lands on Updates.
export function tabOf(
  requested: string | null,
  { extensions = false }: { extensions?: boolean } = {},
): TabId {
  if (requested === "extensions" && !extensions) return "updates";
  if ((TABS as readonly string[]).includes(requested ?? ""))
    return requested as TabId;
  return MOVED[requested ?? ""] ?? "updates";
}

export function aboutOpen(params: { get(key: string): string | null }) {
  return params.get("view") === "about" || params.get("tab") === "about";
}
