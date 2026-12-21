type Searchable = {
  name: string;
  shortDescription: string;
  category: { name: string };
};

/** What `matchesQuery` keeps, best first: the exact name, a name that starts with it, a word of the name, a whole word of the description or category, anything else. Ties go by name. */
export function rankMatches<T extends Searchable>(
  items: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordStart = new RegExp(`\\b${esc}`, "i");
  const wholeWord = new RegExp(`\\b${esc}\\b`, "i");
  const rank = (t: T) => {
    const name = t.name.toLowerCase();
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (wordStart.test(t.name)) return 2;
    if (wholeWord.test(t.shortDescription) || wholeWord.test(t.category.name))
      return 3;
    return matchesQuery(t, q) ? 4 : -1;
  };
  return items
    .map((t) => ({ t, r: rank(t) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r || a.t.name.localeCompare(b.t.name))
    .map(({ t }) => t);
}

/** The store's one search rule: name, description or category, ignoring case. */
export function matchesQuery(t: Searchable, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    t.name.toLowerCase().includes(q) ||
    t.shortDescription.toLowerCase().includes(q) ||
    t.category.name.toLowerCase().includes(q)
  );
}
