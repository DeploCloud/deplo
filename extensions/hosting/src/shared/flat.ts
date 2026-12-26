import { type IconName, ICONS } from "./icons";

/** The panel's flat drawings, without React: same pieces, same greys, one accent each, as SVG nodes. */
const NS = "http://www.w3.org/2000/svg";
type Attributes = Record<string, string | number | undefined>;
type Part = Node | null | false | undefined;

/** An SVG element: `h` makes HTML ones, which draw nothing in here. */
export function s(
  tag: string,
  attributes: Attributes = {},
  ...children: Part[]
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

/** The greys of a drawing, quieter than the page's own: `.flat` sets them. */
export const INK = {
  page: "var(--background)",
  fill: "var(--secondary)",
  faint: "var(--border)",
  line: "var(--ring)",
  text: "var(--muted-foreground)",
  strong: "var(--foreground)",
} as const;
export const LIVE = "var(--success)";
export const INFO = "var(--chart-1)";
export const WARN = "var(--warning)";
export const BAD = "var(--destructive)";
/** What is not there yet. */
export const DASH = "3 3.5";

export const round = (n: number) => Math.round(n * 100) / 100;
export const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** What moves, and how: the names are the classes of the style sheet. */
export const moving = (how: string, ...what: Part[]) =>
  s("g", { class: how }, ...what);
export const group = (...what: Part[]) => s("g", {}, ...what);

export const line = (d: string, stroke: string = INK.line, dash?: string) =>
  s("path", { d, stroke, "stroke-dasharray": dash });

export interface Pen {
  ink?: string;
  fill?: string;
  dash?: string;
}
export const plate = (
  x: number,
  y: number,
  w: number,
  h: number,
  { ink = INK.line, fill = INK.fill, dash, q = 6 }: Pen & { q?: number } = {},
) =>
  s("rect", {
    x: round(x),
    y: round(y),
    width: round(w),
    height: round(h),
    rx: q,
    fill,
    stroke: ink,
    "stroke-dasharray": dash,
  });

/** A line of text, drawn as a bar: a drawing never carries words. */
export const words = (
  x: number,
  y: number,
  w: number,
  ink: string = INK.line,
  h = 2.5,
) =>
  s("rect", {
    x,
    y: y - h / 2,
    width: round(w),
    height: h,
    rx: h / 2,
    fill: ink,
  });

export const spot = (x: number, y: number, r = 2.5, ink: string = INK.text) =>
  s("circle", { cx: round(x), cy: round(y), r, fill: ink });

/** An icon, `x`, `y` its middle. */
export const glyph = (
  name: IconName,
  x: number,
  y: number,
  size: number,
  ink: string = INK.text,
  width?: number,
) =>
  s(
    "g",
    {
      transform: `translate(${round(x - size / 2)} ${round(y - size / 2)}) scale(${round(size / 24)})`,
      stroke: ink,
      "stroke-width": width,
      fill: "none",
    },
    ...ICONS[name].map(([tag, a]) => s(tag, a as Attributes)),
  );

/** A square tile, an icon in its middle; `x`, `y` is the centre. */
export const tile = (
  x: number,
  y: number,
  size: number,
  name?: IconName | null,
  look: Pen & { mark?: string } = {},
) =>
  group(
    plate(x - size / 2, y - size / 2, size, size, { q: size * 0.22, ...look }),
    name && glyph(name, x, y, size * 0.46, look.mark ?? look.ink ?? INK.text),
  );

/** A browser window, its bar 14 px tall. */
export const frame = (
  x: number,
  y: number,
  w: number,
  h: number,
  look: Pen = {},
) =>
  group(
    plate(x, y, w, h, { q: 7, ...look }),
    line(`M${x} ${y + 14}h${w}`, look.ink ?? INK.line, look.dash),
    ...range(3).map((i) => spot(x + 9 + i * 7, y + 7.2, 1.8, INK.line)),
  );

/** A server: a case with its bays, standing on `y`. `lights` says the colour of each, from above. */
export function server(
  x: number,
  y: number,
  w: number,
  units: number,
  {
    ink = INK.line,
    dash,
    lights = [],
    taken = 0,
    accent = INFO,
  }: Pen & {
    lights?: (string | null)[];
    /** How many bays, from below, are full. */
    taken?: number;
    accent?: string;
  } = {},
) {
  const h = units * 17 + 9;
  const top = y - h;
  return group(
    plate(x, top, w, h, { q: 6, ink, dash }),
    ...range(units).map((i) => {
      const full = i >= units - taken;
      const light = lights[i];
      const at = top + 12.5 + i * 17;
      const lamp = spot(x + 14, at, 1.9, light ?? INK.faint);
      return group(
        plate(x + 7, top + 7 + i * 17, w - 14, 11, {
          q: 2.5,
          dash,
          ink: full ? accent : ink,
          fill: full ? tinted(accent) : INK.page,
        }),
        light ? moving(`blink b${i % 3}`, lamp) : lamp,
        words(x + 21, at, w - 34, full ? accent : INK.faint, 1.5),
      );
    }),
  );
}
/** A colour laid thin over the page. */
export const tinted = (ink: string) =>
  `color-mix(in srgb, ${ink} 16%, var(--background))`;

/** A store of data standing on `y`, `x` its middle. */
export function cylinder(
  x: number,
  y: number,
  w: number,
  h: number,
  { ink = INK.line, fill = INK.fill, dash }: Pen = {},
  bands = 1,
) {
  const e = round(w * 0.16);
  const [l, t, r] = [x - w / 2, y - h, w / 2];
  const arc = (at: number) =>
    `M${l} ${round(at)}A${r} ${e} 0 0 0 ${l + w} ${round(at)}`;
  return s(
    "g",
    { stroke: ink, fill, "stroke-dasharray": dash },
    s("path", {
      d: `M${l} ${t + e}V${y - e}A${r} ${e} 0 0 0 ${l + w} ${y - e}V${t + e}`,
    }),
    s("ellipse", { cx: x, cy: t + e, rx: r, ry: e }),
    ...range(bands).map((i) =>
      s("path", {
        d: arc(t + e + ((i + 1) * (h - 2 * e)) / (bands + 1)),
        fill: "none",
      }),
    ),
  );
}

/** A filled round marker, cut out of what is behind it. */
export const mark = (
  x: number,
  y: number,
  name: IconName,
  ink: string = LIVE,
  r = 9,
) =>
  s(
    "g",
    { class: "scaled" },
    s("circle", { cx: x, cy: y, r: r * 1.3, fill: INK.page }),
    s("circle", { cx: x, cy: y, r, fill: ink }),
    glyph(name, x, y, r * 1.15, INK.page, 3),
  );

/** A plug at the end of its cable, prongs toward `dir`; `x` is where the cable meets it. */
export const plug = (
  x: number,
  y: number,
  dir: 1 | -1,
  {
    ink = INK.line,
    fill = INK.fill,
    prongs = false,
  }: Pen & { prongs?: boolean } = {},
) =>
  s(
    "g",
    {
      transform: `translate(${x} ${y}) scale(${dir * 1.25} 1.25)`,
      stroke: ink,
    },
    s("path", { d: "M0 -9h6a7 7 0 0 1 7 7v4a7 7 0 0 1 -7 7h-6z", fill }),
    prongs && s("path", { d: "M13 -4h6M13 4h6" }),
  );

/** What is owed, torn off at its foot. */
export function receipt(
  x: number,
  y: number,
  w: number,
  h: number,
  { ink = INK.line, fill = INK.fill, dash }: Pen = {},
  accent: string = INK.line,
) {
  const teeth = 6;
  const step = w / teeth;
  const foot = range(teeth)
    .map(() => `l${round(-step / 2)} -6l${round(-step / 2)} 6`)
    .join("");
  return group(
    s("path", {
      d: `M${x} ${y + 6}q0 -6 6 -6h${w - 12}q6 0 6 6V${y + h}${foot}z`,
      fill,
      stroke: ink,
      "stroke-dasharray": dash,
    }),
    words(x + 14, y + 20, w * 0.34, accent, 5),
    ...range(3).map((i) =>
      group(
        words(x + 14, y + 38 + i * 13, w * 0.36, INK.faint),
        words(x + w - 28, y + 38 + i * 13, 14, INK.faint),
      ),
    ),
    line(`M${x + 14} ${y + 76}h${w - 28}`, INK.faint, "2 3"),
    words(x + w - 38, y + 90, 24, accent, 5),
  );
}

export function envelope(
  x: number,
  y: number,
  w: number,
  h: number,
  { ink = INK.line, fill = INK.fill, dash }: Pen = {},
) {
  return s(
    "g",
    { stroke: ink, "stroke-dasharray": dash, fill: "none" },
    s("rect", { x, y, width: w, height: h, rx: 7, fill }),
    s("path", {
      d: `M${x + 3} ${y + 4}L${x + w / 2 - 5} ${y + h * 0.54}q5 4 10 0L${x + w - 3} ${y + 4}`,
    }),
  );
}

/** A box with its tape, standing on `y`; `x` is its middle. */
export const crate = (
  x: number,
  y: number,
  w: number,
  name: IconName | null,
  { ink = INK.line, fill = INK.fill, dash }: Pen = {},
) => {
  const h = round(w * 0.86);
  const lid = round(h * 0.26);
  return group(
    plate(x - w / 2, y - h, w, h, { ink, fill, dash, q: 6 }),
    line(
      `M${x - w / 2} ${round(y - h + lid)}h${w}M${round(x - w * 0.1)} ${y - h}v${lid}M${round(x + w * 0.1)} ${y - h}v${lid}`,
      ink,
      dash,
    ),
    name && glyph(name, x, y - (h - lid) / 2, (h - lid) * 0.62, ink),
  );
};

/** Somebody, as on their account: `x`, `y` is the middle. */
export const face = (
  x: number,
  y: number,
  r: number,
  { ink = INK.line, fill = INK.fill, dash }: Pen = {},
  inner: string = "none",
) => {
  const k = r / 30;
  const at = (n: number) => round(n * k);
  return s(
    "g",
    { stroke: ink, "stroke-dasharray": dash },
    s("circle", { cx: x, cy: y, r, fill }),
    s("circle", { cx: x, cy: y - at(7), r: at(9), fill: inner }),
    s("path", {
      fill: inner,
      d: `M${x - at(19)} ${y + at(23)}C${x - at(18)} ${y + at(13)} ${x - at(10)} ${y + at(9)} ${x} ${y + at(9)}S${x + at(18)} ${y + at(13)} ${x + at(19)} ${y + at(23)}`,
    }),
  );
};

/** An address on its plate. */
export const address = (
  x: number,
  y: number,
  w: number,
  look: Pen = {},
  ink: string = look.ink ?? INK.line,
) =>
  group(
    plate(x, y, w, 24, { q: 12, ...look }),
    spot(x + 13, y + 12, 3, ink),
    ...range(4).map((i) =>
      words(
        round(x + 23 + i * ((w - 33) / 4)),
        y + 12,
        round((w - 33) / 4 - 4),
        i > 2 ? ink : INK.faint,
        3.5,
      ),
    ),
  );

/** A drawing: `view` is its viewBox, `scale` how big it is when nothing says otherwise. */
export function draw(
  name: string,
  view: readonly [number, number, number, number],
  scale: number,
  ...children: Part[]
): SVGElement {
  return s(
    "svg",
    {
      class: `flat ${name}`,
      viewBox: view.join(" "),
      width: round(view[2] * scale),
      height: round(view[3] * scale),
      "aria-hidden": "true",
    },
    ...children,
  );
}
