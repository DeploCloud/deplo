import { draw, face, glyph, group, line, plate, range, s } from "./flat";
import type { IconName } from "./icons";

/* Outline drawings, as the panel's: what an empty place is waiting for. No two alike. */
const INK = "currentColor";
const DASH = "3 4";
const SOLID = { ink: INK, fill: "var(--background)" };
const GHOST = { ...SOLID, dash: DASH };

const sketch = (w: number, h: number, ...parts: Node[]) =>
  draw("sketch", [0, 0, w, h], 1, ...parts);
const row = (x: number, y: number, w: number, ghost = false) =>
  line(`M${x} ${y}h${w}`, INK, ghost ? DASH : undefined);
/** A status on top of the rest, cut out of it. */
const badge = (x: number, y: number, name: IconName) =>
  group(
    s("circle", {
      cx: x,
      cy: y,
      r: 18,
      fill: "var(--background)",
      stroke: "var(--background)",
      "stroke-width": 6,
    }),
    s("circle", { cx: x, cy: y, r: 16, fill: "none", stroke: INK }),
    glyph(name, x, y, 17, INK),
  );
const arrow = (x: number, y: number, to: number) =>
  line(`M${x} ${y}H${to}M${to - 6} ${y - 5}l6 5l-6 5`, INK, DASH);
const rack = (x: number, y: number, ghost = false, units = 3) => {
  const look = ghost ? GHOST : SOLID;
  return group(
    plate(x, y, 80, units * 24 + 8, { ...look, q: 8 }),
    ...range(units).map((i) =>
      group(
        plate(x + 8, y + 8 + i * 24, 64, 16, { ...look, q: 4 }),
        s("circle", { cx: x + 18, cy: y + 16 + i * 24, r: 1.8, stroke: INK }),
        row(x + 28, y + 16 + i * 24, 34, ghost),
      ),
    ),
  );
};
const sheet = (x: number, y: number, ghost = false) =>
  group(
    s("path", {
      d: `M${x + 57} ${y}H${x + 7}q-7 0 -7 7v72q0 7 7 7h58q7 0 7 -7V${y + 15}zv10q0 5 5 5h10`,
      fill: "var(--background)",
      stroke: INK,
      "stroke-dasharray": ghost ? DASH : undefined,
    }),
    ...[40, 30, 44].map((w, i) => row(x + 13, y + 32 + i * 15, w, ghost)),
  );
const box = (x: number, y: number, ghost = false, name?: IconName) =>
  group(
    plate(x, y, 76, 66, { ...(ghost ? GHOST : SOLID), q: 7 }),
    row(x, y + 17, 76, ghost),
    name
      ? glyph(name, x + 38, y + 41, 28, INK)
      : line(`M${x + 30} ${y + 17}v15h16v-15`, INK, ghost ? DASH : undefined),
  );
const pill = (x: number, y: number, ghost = false) =>
  group(
    plate(x, y, 84, 26, { ...(ghost ? GHOST : SOLID), q: 13 }),
    s("circle", { cx: x + 14, cy: y + 13, r: 3, stroke: INK }),
    row(x + 26, y + 13, 42, ghost),
  );

const SKETCHES = {
  customers: () =>
    sketch(
      188,
      76,
      face(34, 42, 30, GHOST),
      face(154, 42, 30, GHOST),
      face(94, 38, 36, SOLID),
    ),
  services: () =>
    sketch(226, 82, rack(2, 1), arrow(92, 41, 136), box(148, 8, true, "box")),
  match: () =>
    sketch(
      140,
      96,
      plate(1, 13, 112, 80, { ...SOLID, q: 8 }),
      ...[56, 72, 44, 62].map((w, i) => row(17, 31 + i * 15, w)),
      badge(113, 19, "search"),
    ),
  products: () => sketch(114, 84, box(6, 17, true), badge(82, 19, "plus")),
  servers: () =>
    sketch(
      200,
      82,
      rack(1, 1, true),
      rack(119, 1, true),
      badge(100, 41, "plus"),
    ),
  addresses: () =>
    sketch(
      226,
      86,
      rack(1, 3),
      line("M81 43H108M108 15V71M108 15H138M108 43H138M108 71H138", INK, DASH),
      pill(138, 2),
      pill(138, 30, true),
      pill(138, 58, true),
    ),
  integrations: () =>
    sketch(
      240,
      88,
      sheet(1, 1),
      line("M73 44H98M142 44H159", INK),
      s("path", {
        d: "M98 35h6a7 7 0 0 1 7 7v4a7 7 0 0 1 -7 7h-6zM111 40h6M111 48h6",
        stroke: INK,
      }),
      s("path", {
        d: "M142 35h-6a7 7 0 0 0 -7 7v4a7 7 0 0 0 7 7h6z",
        stroke: INK,
      }),
      rack(159, 4),
    ),
  requests: () =>
    sketch(220, 88, sheet(1, 1), arrow(84, 44, 130), frameOf(142, 8, true)),
  log: () => sketch(122, 100, sheet(8, 12, true), badge(80, 20, "user")),
  history: () =>
    sketch(
      200,
      76,
      s("circle", { cx: 38, cy: 38, r: 36, stroke: INK }),
      line("M38 16V38L52 47M38 6v3M38 67v3M6 38h3M67 38h3", INK),
      pill(94, 8),
      pill(94, 42, true),
    ),
  nobody: () =>
    sketch(
      180,
      74,
      face(36, 37, 34, SOLID),
      arrow(80, 37, 106),
      box(116, 4, true),
    ),
} satisfies Record<string, () => SVGElement>;

function frameOf(x: number, y: number, ghost: boolean) {
  const look = ghost ? GHOST : SOLID;
  return group(
    plate(x, y, 76, 72, { ...look, q: 8 }),
    row(x, y + 15, 76, ghost),
    ...[42, 30].map((w, i) => row(x + 13, y + 34 + i * 16, w, ghost)),
  );
}
export type SketchName = keyof typeof SKETCHES;
export const sketchOf = (name: SketchName) => SKETCHES[name]();
