import {
  address,
  BAD,
  crate,
  DASH,
  draw,
  face,
  frame,
  glyph,
  group,
  INFO,
  INK,
  line,
  LIVE,
  mark,
  moving,
  type Pen,
  plate,
  plug,
  range,
  receipt,
  s,
  server,
  spot,
  tile,
  tinted,
  WARN,
  words,
} from "./flat";
import type { IconName } from "./icons";

/* Filled scenes, one stage for all: the page never jumps between two of them. */
const FOOT = 226;
const scene = (...parts: Parameters<typeof group>) =>
  draw("scene", [0, 0, 360, 250], 1, ...parts);
const ground = (from = 24, to = 336) =>
  line(`M${from} ${FOOT}H${to}`, INK.faint);

export type Look = "active" | "coming" | "stopped" | "failed";
export const LOOKS: Record<Look, Pen & { ink: string }> = {
  active: { ink: INFO, fill: tinted(INFO) },
  coming: { ink: INFO, fill: INK.page, dash: DASH },
  stopped: { ink: WARN, fill: tinted(WARN) },
  failed: { ink: BAD, fill: INK.page, dash: DASH },
};
const EMPTY: Pen = { ink: INK.line, fill: INK.page, dash: DASH };

/** The billing system and the server, and how far the cable between the two has come. */
export function cable(state: "apart" | "joined" | "live") {
  const live = state === "live";
  const ink = live ? LIVE : INFO;
  const pen = { ink, fill: tinted(ink) };
  const at = 150;
  return scene(
    ground(),
    receipt(38, 104, 88, FOOT - 104, { ink: INK.text }, ink),
    server(240, FOOT, 84, 6, {
      ink: INK.text,
      lights: range(6).map(() => (live ? LIVE : INK.text)),
    }),
    ...(state === "apart"
      ? [
          moving(
            "near",
            line(`M126 ${at}H152`),
            plug(152, at, 1, { ink: INK.text, prongs: true }),
          ),
          line(`M214 ${at}H240`, INFO),
          plug(214, at, -1, { ink: INFO, fill: INFO }),
        ]
      : [
          s("path", {
            class: "drawn",
            pathLength: 1,
            d: `M126 ${at}H240`,
            stroke: ink,
          }),
          plug(167, at, 1, pen),
          plug(199, at, -1, pen),
        ]),
    ...(live
      ? range(3).map((n) => moving(`packet p${n}`, spot(126, at, 3.5, LIVE)))
      : []),
  );
}

export type ProductStep = "sells" | "app" | "size" | "extras" | "name";
/** A product being put together, as its label: each step writes its piece. */
export function productArt(
  step: ProductStep,
  what: {
    managed: boolean;
    dedicated: boolean;
    /** vCPU, memory and disk, each from 0 to 1. */
    sizes: number[];
  },
) {
  const at = ["sells", "app", "size", "extras", "name"].indexOf(step);
  const [x, w, top] = [98, 164, 24];
  return scene(
    line("M180 40C180 14 214 22 230 4", INK.line),
    plate(x, top, w, 210, { q: 14, ink: INK.text }),
    s("circle", { cx: 180, cy: 42, r: 5, fill: INK.page, stroke: INK.text }),
    ...(what.managed
      ? [
          [163, 78],
          [197, 78],
          [163, 112],
          [197, 112],
        ].map(([cx, cy], i) =>
          tile(cx, cy, 28, null, at > 0 || !i ? LOOKS.active : LOOKS.coming),
        )
      : [tile(180, 95, 64, "box", LOOKS.active)]),
    at === 4
      ? moving("rise", words(136, 146, 88, INK.strong, 6))
      : plate(136, 141, 88, 10, { ...EMPTY, q: 5 }),
    ...(["cpu", "memory-stick", "hard-drive"] as const).map((name, i) => {
      const y = 170 + i * 16;
      return group(
        glyph(name, 124, y, 11, at < 2 ? INK.line : INK.text),
        at < 2
          ? line(`M138 ${y}H238`, INK.line, DASH)
          : words(138, y, 100, INK.faint, 5),
        at >= 2 &&
          moving(
            at === 2 ? `fill b${i}` : "",
            words(138, y, Math.max(6, what.sizes[i] * 100), INFO, 5),
          ),
      );
    }),
    at >= 3 &&
      moving(
        "bob",
        address(
          226,
          200,
          98,
          what.dedicated
            ? { ink: INFO, fill: tinted(INFO) }
            : { ink: INK.text },
        ),
      ),
    at === 4 && mark(x + w - 6, top + 6, "check"),
  );
}

/** A service on its way: it lands on its server, again and again until it is there. */
export const landing = () =>
  scene(
    ground(),
    server(126, FOOT, 108, 5, {
      ink: INK.text,
      lights: [INFO, LIVE, LIVE, LIVE, LIVE],
    }),
    plate(152, 74, 56, 56, { ...EMPTY, q: 8 }),
    moving("drop", crate(180, 132, 58, "box", LOOKS.active)),
  );

/** The colour a number of the drawing beside it stands for. */
export const swatch = (look: Look) =>
  draw(
    "still",
    [0, 0, 16, 16],
    1,
    plate(2, 2, 12, 12, { ...LOOKS[look], q: 3.5 }),
  );

/** A server, and how much of it is sold: its bays fill from below. */
export function rack(sold: number | null, look: "on" | "off" | "refused") {
  const units = 5;
  const taken = sold === null ? 0 : Math.ceil(Math.min(1, sold) * units);
  const ink = { on: LIVE, off: BAD, refused: WARN }[look];
  return draw(
    "still",
    [0, 0, 104, 100],
    1,
    server(4, 97, 96, units, {
      ink: look === "on" ? INK.text : INK.line,
      dash: look === "off" ? DASH : undefined,
      lights: range(units).map((i) =>
        !i || (look === "on" && i >= units - taken) ? ink : null,
      ),
      taken,
      accent: sold !== null && sold > 1 ? BAD : INFO,
    }),
  );
}

/** What a product gives, at its size beside the biggest one: vCPU, memory and disk. */
export function goods(managed: boolean, sizes: number[], onSale: boolean) {
  const pen = onSale ? LOOKS.active : EMPTY;
  return draw(
    "still",
    [0, 0, 104, 64],
    1,
    ...(managed
      ? [
          [16, 18],
          [46, 18],
          [16, 48],
          [46, 48],
        ].map(([x, y]) => tile(x, y, 25, null, pen))
      : [tile(31, 33, 56, "box", pen)]),
    ...sizes.map((size, i) => {
      const h = Math.max(6, size * 56);
      return group(
        plate(70 + i * 12, 5, 6, 56, { q: 3, ink: "none", fill: INK.faint }),
        plate(70 + i * 12, 61 - h, 6, h, {
          q: 3,
          ink: "none",
          fill: onSale ? INFO : INK.line,
        }),
      );
    }),
  );
}

const SAID: Record<Look, [IconName, string]> = {
  active: ["check", LIVE],
  coming: ["clock", INFO],
  stopped: ["pause", WARN],
  failed: ["x", BAD],
};
/** One service on its server, in the state it is in. */
export function standingArt(look: Look, managed: boolean) {
  const pen = LOOKS[look];
  const [name, ink] = SAID[look];
  return scene(
    ground(),
    server(116, FOOT, 128, 4, {
      ink: INK.text,
      lights: [ink, INK.text, INK.text, INK.text],
    }),
    ...(managed
      ? [
          [137, 128],
          [180, 128],
          [223, 128],
          [158.5, 85],
          [201.5, 85],
        ].map(([x, y]) => tile(x, y, 37, "box", pen))
      : [
          frame(114, 46, 132, 100, { ...pen, fill: INK.fill }),
          tile(180, 104, 48, "box", pen),
        ]),
    mark(managed ? 226 : 246, managed ? 66 : 48, name, ink, 12),
  );
}

/** Somebody's badge, and on it a tile for each thing they have. */
export function owner(looks: Look[]) {
  return scene(
    plate(158, 12, 44, 20, { q: 6, ink: INK.line, fill: INK.faint }),
    plate(92, 24, 176, 212, { q: 14, ink: INK.text }),
    plate(166, 34, 28, 6, { q: 3, ink: "none", fill: INK.page }),
    face(180, 88, 32, { ink: "none", fill: INFO }, INK.page),
    words(132, 138, 96, INK.text, 5),
    words(152, 152, 56, INK.line, 4),
    line("M108 174H252", INK.faint),
    ...range(5).map((i) =>
      tile(
        124 + i * 28,
        204,
        21,
        null,
        looks[i] ? LOOKS[looks[i]] : { ...EMPTY, ink: INK.line },
      ),
    ),
  );
}

/** The logs, and the line one is after. */
export const searching = () =>
  scene(
    ...[20, 268].map((x) =>
      group(
        plate(x, 66, 72, 124, { dash: DASH }),
        ...range(5).map((i) =>
          words(x + 14, 88 + i * 20, 24 + ((i * 17) % 22), INK.faint),
        ),
      ),
    ),
    frame(66, 34, 228, 184, { ink: INK.text }),
    ...range(8).map((i) => {
      const ink = i === 4 ? INFO : INK.line;
      const y = 68 + i * 18;
      return group(
        spot(84, y, 2, ink),
        words(96, y, 78 + ((i * 47) % 92), i === 4 ? INFO : INK.faint, 3.5),
      );
    }),
    moving(
      "scan",
      s("path", {
        d: "M242 162L262 182",
        stroke: INK.page,
        "stroke-width": 11,
      }),
      s("path", { d: "M242 162L262 182", stroke: INFO, "stroke-width": 5 }),
      s("circle", {
        cx: 222,
        cy: 142,
        r: 28,
        fill: "color-mix(in srgb, var(--chart-1) 12%, transparent)",
        stroke: INFO,
        "stroke-width": 2.5,
      }),
    ),
  );
