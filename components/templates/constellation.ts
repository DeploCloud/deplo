// The search constellation's geometry and timing, kept pure so it renders the same on the server.

import type { Storefront } from "@/lib/templates/types";

export interface Spot {
  x: number;
  y: number;
  top: boolean;
}

export interface Star {
  x: number;
  y: number;
  size: number;
  near: boolean;
}

// The field the jitter and the clear zones are measured against; positions stay fractions.
const W = 1120;
const H = 440;
const BAR_HALF = 310;
const TILE_CLEARANCE = 80;

/** Two rows arched the same way around the bar, like a banner, each centred. */
export function placeTiles(top: number, bottom: number): Spot[] {
  const row = (count: number, isTop: boolean) => {
    const step = Math.min(0.2, 0.72 / Math.max(1, count - 1));
    return Array.from({ length: count }, (_, i) => {
      const t = count > 1 ? (i / (count - 1)) * 2 - 1 : 0;
      return {
        x: 0.5 + (i - (count - 1) / 2) * step,
        y: (isTop ? 0.13 : 0.79) + 0.08 * t ** 2,
        top: isTop,
      };
    });
  };
  return [...row(top, true), ...row(bottom, false)];
}

/** A grid shaken by a fixed seed, empty around the bar and the tiles. */
export function scatter(count: number, spots: Spot[]): Star[] {
  if (count === 0) return [];
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars: Star[] = [];
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 14; c++) {
      const x = (c + 0.5) / 14 + ((rnd() - 0.5) * 36) / W;
      const y = (r + 0.5) / 5 + ((rnd() - 0.5) * 30) / H;
      const jitter = rnd();
      if (Math.abs(x - 0.5) * W < BAR_HALF && Math.abs(y - 0.5) * H < 64)
        continue;
      if (
        spots.some(
          (s) => Math.hypot((s.x - x) * W, (s.y - y) * H) < TILE_CLEARANCE,
        )
      )
        continue;
      const d = Math.hypot(x - 0.5, y - 0.5);
      stars.push({
        x,
        y,
        size: Math.round(30 - d * 24 + jitter * 5),
        near: d < 0.3,
      });
    }
  return stars;
}

function shuffle<T>(items: T[], rnd: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A new arrangement per visit: the tiles trade places across both rows and the backdrop reorders. */
export function shuffleConstellation(
  c: Storefront["constellation"],
  rnd: () => number = Math.random,
): Storefront["constellation"] {
  const tiles = shuffle([...c.top, ...c.bottom], rnd);
  return {
    ...c,
    top: tiles.slice(0, c.top.length),
    bottom: tiles.slice(c.top.length),
    backdrop: shuffle(c.backdrop, rnd),
  };
}

const TYPE_MS = 70;
const ERASE_MS = 30;
const HOLD_MS = 2600;
const PAUSE_MS = 400;

const span = (query: string) =>
  query.length * (TYPE_MS + ERASE_MS) + HOLD_MS + PAUSE_MS;

/** The idle bar types each search, holds it, erases it, then moves to the next. */
export function demoFrame(
  searches: string[],
  ms: number,
): { index: number; text: string; holding: boolean } {
  if (searches.length === 0) return { index: 0, text: "", holding: false };
  const cycle = searches.reduce((sum, q) => sum + span(q), 0);
  let t = ms % cycle;
  for (const [index, query] of searches.entries()) {
    const typing = query.length * TYPE_MS;
    if (t < typing)
      return {
        index,
        text: query.slice(0, Math.floor(t / TYPE_MS)),
        holding: false,
      };
    t -= typing;
    if (t < HOLD_MS) return { index, text: query, holding: true };
    t -= HOLD_MS;
    const erasing = query.length * ERASE_MS;
    if (t < erasing)
      return {
        index,
        text: query.slice(0, query.length - Math.ceil(t / ERASE_MS)),
        holding: false,
      };
    t -= erasing;
    if (t < PAUSE_MS) return { index, text: "", holding: false };
    t -= PAUSE_MS;
  }
  return { index: 0, text: "", holding: false };
}

/** The first frame shows the first search typed in full, so the server render is never empty. */
export function firstHold(searches: string[]): number {
  return (searches[0]?.length ?? 0) * TYPE_MS;
}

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
