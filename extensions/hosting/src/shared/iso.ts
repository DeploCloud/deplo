import { type IconName, ICONS } from "./icons";

/** The panel's isometric drawings, without React: same grid, same tones, as SVG nodes. */
const NS = "http://www.w3.org/2000/svg";
type Attributes = Record<string, string | number | undefined>;

/** An SVG element: `h` makes HTML ones, which draw nothing in here. */
export function s(
  tag: string,
  attributes: Attributes = {},
  ...children: (Node | null | false)[]
): SVGElement {
  const node = document.createElementNS(NS, tag) as SVGElement;
  for (const [name, value] of Object.entries(attributes))
    if (value !== undefined) node.setAttribute(name, String(value));
  node.append(...children.filter((c) => c instanceof Node));
  return node;
}

/** Drawn for the eye only: the words beside it say the same. */
export const icon = (name: IconName, size = 16) =>
  s(
    "svg",
    {
      class: "icon",
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      "aria-hidden": "true",
    },
    ...ICONS[name].map(([tag, attributes]) => s(tag, attributes as Attributes)),
  );

const RUN = 48;
/** One grid step along an edge, in px. */
export const UNIT = 32 * Math.sqrt(3);
const COS = RUN / UNIT;
export const round = (n: number) => Math.round(n * 100) / 100;

/** A point in grid steps: x runs down-right, y down-left, z up. */
export type P = readonly [number, number, number];
export interface Shape {
  at: P;
  size: P;
}
export const pt = ([x, y, z]: P) =>
  [round((x - y) * RUN), round(((x + y) / 2 - z) * UNIT)] as const;
export const poly = (points: P[]) =>
  points.map((p) => pt(p).join(",")).join(" ");

export interface Tone {
  top: string;
  left: string;
  right: string;
  stroke: string;
  dash?: string;
}
export const PLAIN: Tone = {
  top: "var(--iso-top)",
  left: "var(--iso-left)",
  right: "var(--iso-right)",
  stroke: "var(--ring)",
};
export const FLOOR: Tone = { ...PLAIN, top: "var(--iso-floor)" };
/** The strokes of an empty state: a face hides what is behind it and has no colour. */
export const LINE: Tone = {
  top: "var(--background)",
  left: "var(--background)",
  right: "var(--background)",
  stroke: "currentColor",
};
/** What is not there yet. */
export const GHOST: Tone = {
  top: "none",
  left: "none",
  right: "none",
  stroke: "currentColor",
  dash: "4 4",
};
const mix = (color: string, amount: string) =>
  `color-mix(in srgb, ${color} var(${amount}), var(--iso-base))`;
export const tint = (color: string): Tone => ({
  top: color,
  left: mix(color, "--iso-shade-left"),
  right: mix(color, "--iso-shade-right"),
  stroke: color,
});
export const INFO = tint("var(--info)");
export const GOOD = tint("var(--success)");

/** What moves, and how: the names are the classes of the style sheet. */
export const moving = (how: string, ...what: Node[]) =>
  s("g", { class: how }, ...what);

export function box(
  at: P,
  size: P,
  tone: Tone = PLAIN,
  ...children: Node[]
): SVGElement {
  const [x, y, z] = at;
  const [w, d, h] = size;
  const [X, Y, Z] = [x + w, y + d, z + h];
  const face = (fill: string, points: P[]) =>
    s("polygon", { fill, points: poly(points) });
  return s(
    "g",
    { stroke: tone.stroke, "stroke-dasharray": tone.dash },
    h > 0 &&
      face(tone.left, [
        [x, Y, z],
        [X, Y, z],
        [X, Y, Z],
        [x, Y, Z],
      ]),
    h > 0 &&
      face(tone.right, [
        [X, y, z],
        [X, Y, z],
        [X, Y, Z],
        [X, y, Z],
      ]),
    face(tone.top, [
      [x, y, Z],
      [X, y, Z],
      [X, Y, Z],
      [x, Y, Z],
    ]),
    ...children,
  );
}

type Face = "left" | "right" | "top";
const PLANE: Record<Face, readonly number[]> = {
  left: [COS, 0.5, 0, 1],
  right: [COS, -0.5, 0, 1],
  top: [COS, 0.5, -COS, 0.5],
};
/** A flat drawing laid on a plane, from its top-left corner; a grid step is UNIT px of it. */
export const on = (face: Face, at: P, ...children: Node[]) =>
  s(
    "g",
    { transform: `matrix(${[...PLANE[face].map(round), ...pt(at)]})` },
    ...children,
  );

/** An icon on a plane, `size` grid steps wide. */
export const iconOn = (
  face: Face,
  at: P,
  name: IconName,
  size: number,
  color = "currentColor",
) =>
  on(
    face,
    at,
    s(
      "g",
      {
        transform: `scale(${round((size * UNIT) / 24)})`,
        stroke: color,
        fill: "none",
      },
      ...ICONS[name].map(([tag, a]) => s(tag, a as Attributes)),
    ),
  );

/** Lines of text on a plane, as bars: `rows` are how long each one is, in grid steps. */
export const text = (
  face: Face,
  at: P,
  rows: number[],
  color = "var(--ring)",
) =>
  on(
    face,
    at,
    ...rows.map((w, i) =>
      s("line", {
        x1: 0,
        x2: round(w * UNIT),
        y1: i * 10,
        y2: i * 10,
        stroke: color,
      }),
    ),
  );

export const line = (points: P[], attributes: Attributes = {}) =>
  s("polyline", {
    points: poly(points),
    fill: "none",
    stroke: "var(--ring)",
    ...attributes,
  });

const RX = RUN * Math.SQRT2;
const RY = UNIT / Math.SQRT2;

/** A cylinder standing on `at`, its centre: `bands` cut its side like platters. */
export function tube(
  at: P,
  r: number,
  h: number,
  tone: Tone = PLAIN,
  bands = 0,
): SVGElement {
  const [cx, cy] = pt(at);
  const [rx, ry] = [round(RX * r), round(RY * r)];
  const top = cy - h * UNIT;
  const arc = (y: number) =>
    `M${cx - rx} ${round(y)}A${rx} ${ry} 0 0 0 ${cx + rx} ${round(y)}`;
  return s(
    "g",
    { stroke: tone.stroke, "stroke-dasharray": tone.dash },
    s("path", {
      fill: tone.left,
      d: `M${cx - rx} ${round(top)}V${cy}A${rx} ${ry} 0 0 0 ${cx + rx} ${cy}V${round(top)}`,
    }),
    ...Array.from({ length: bands }, (_, i) =>
      s("path", {
        fill: "none",
        d: arc(top + ((i + 1) * (cy - top)) / (bands + 1)),
      }),
    ),
    s("ellipse", { fill: tone.top, cx, cy: round(top), rx, ry }),
  );
}

export function person(at: P, tone: Tone = PLAIN): SVGElement {
  const [cx, cy] = pt([at[0], at[1], at[2] + 0.92]);
  return s(
    "g",
    {},
    tube(at, 0.3, 0.45, tone),
    s("circle", {
      cx,
      cy,
      r: 11,
      fill: tone.top,
      stroke: tone.stroke,
      "stroke-dasharray": tone.dash,
    }),
  );
}

export function globe(at: P, r: number, tone: Tone = PLAIN): SVGElement {
  const [cx, cy] = pt([at[0], at[1], at[2] + r * 1.2]);
  const R = round(RX * r);
  return s(
    "g",
    { stroke: tone.stroke, "stroke-dasharray": tone.dash, fill: "none" },
    s("circle", { cx, cy, r: R, fill: tone.top }),
    s("ellipse", { cx, cy, rx: R, ry: round(R * 0.36) }),
    s("ellipse", { cx, cy, rx: round(R * 0.42), ry: R }),
  );
}

/** A server: units one on the other, a light on each. `lights` says the colour of each, from below. */
export function server(
  at: P,
  units: number,
  lights: (string | null)[] = [],
  tone: Tone = PLAIN,
): SVGElement {
  const [x, y, z] = at;
  const H = 0.46;
  return s(
    "g",
    {},
    ...Array.from({ length: units }, (_, i) => {
      const up = z + i * H;
      const light = lights[i];
      return box(
        [x, y, up],
        [1.5, 1.2, H],
        tone,
        text("left", [x + 0.18, y + 1.2, up + H / 2], [0.55], tone.stroke),
        on(
          "left",
          [x + 1.26, y + 1.2, up + H / 2],
          light
            ? moving(
                `blink b${i % 3}`,
                s("circle", { r: 3.2, fill: light, stroke: "none" }),
              )
            : s("circle", { r: 2.6, fill: "none", stroke: tone.stroke }),
        ),
      );
    }),
  );
}

/** Standing upright and facing left: a screen, a sheet, a sign. `body` is drawn from its top-left corner. */
export const panel = (
  [x, y, z]: P,
  w: number,
  h: number,
  tone: Tone = PLAIN,
  ...body: Node[]
) =>
  box([x, y, z], [w, 0.1, h], tone, on("left", [x, y + 0.1, z + h], ...body));

let ids = 0;
/** The floor of a filled drawing, fading out from `at`. */
export function grid(at: P, radius = 300): SVGElement {
  const id = `iso${++ids}`;
  const [cx, cy] = pt(at);
  const far = 8;
  const lines: SVGElement[] = [];
  for (let i = -far; i <= far; i++) {
    const [x, y] = [Math.round(at[0]) + i, Math.round(at[1]) + i];
    lines.push(
      line(
        [
          [x, at[1] - far, 0],
          [x, at[1] + far, 0],
        ],
        { stroke: "var(--border)" },
      ),
      line(
        [
          [at[0] - far, y, 0],
          [at[0] + far, y, 0],
        ],
        { stroke: "var(--border)" },
      ),
    );
  }
  const area = {
    x: cx - radius,
    y: cy - radius,
    width: radius * 2,
    height: radius * 2,
  };
  return s(
    "g",
    {},
    s(
      "radialGradient",
      { id: `${id}f`, gradientUnits: "userSpaceOnUse", cx, cy, r: radius },
      s("stop", { offset: 0.3, "stop-color": "#fff" }),
      s("stop", { offset: 1, "stop-color": "#000" }),
    ),
    s(
      "mask",
      { id, maskUnits: "userSpaceOnUse", ...area },
      s("rect", { ...area, fill: `url(#${id}f)` }),
    ),
    s("g", { mask: `url(#${id})`, "stroke-width": 1 }, ...lines),
  );
}

/** A drawing big enough for every corner of `shapes`, at `scale`. */
export function draw(
  name: string,
  shapes: Shape[],
  scale: number,
  ...children: Node[]
): SVGElement {
  const corners = shapes.flatMap(({ at: [x, y, z], size: [w, d, h] }) =>
    [0, w].flatMap((dx) =>
      [0, d].flatMap((dy) => [0, h].map((dz) => pt([x + dx, y + dy, z + dz]))),
    ),
  );
  const [xs, ys] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
  const [left, top] = [Math.min(...xs) - 6, Math.min(...ys) - 6];
  const [w, h] = [Math.max(...xs) + 6 - left, Math.max(...ys) + 6 - top];
  return s(
    "svg",
    {
      class: `art ${name}`,
      viewBox: [left, top, w, h].map(round).join(" "),
      width: round(w * scale),
      height: round(h * scale),
      "aria-hidden": "true",
    },
    ...children,
  );
}
