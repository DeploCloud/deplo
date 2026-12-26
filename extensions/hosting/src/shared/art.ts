import type { StepName } from "../staff/overview";
import type { IconName } from "./icons";
import {
  box,
  draw,
  FLOOR,
  GHOST,
  globe,
  GOOD,
  grid,
  iconOn,
  INFO,
  LINE,
  line,
  moving,
  on,
  type P,
  panel,
  person,
  PLAIN,
  poly,
  round,
  s,
  server,
  type Shape,
  text,
  tint,
  type Tone,
  tube,
  UNIT,
} from "./iso";

/* Filled scenes: what a step does. One stage, so the page never jumps between two of them. */
const STAGE: Shape = { at: [0, 0, 0], size: [3.6, 3.6, 1.9] };
const scene = (...children: Node[]) =>
  draw("scene", [STAGE], 0.92, grid([1.8, 1.8, 0]), ...children);
/** A small drawing for the line of a list: no floor, and it stands still. */
const still = (shape: Shape, scale: number, ...children: Node[]) =>
  draw("still", [shape], scale, ...children);
const pad = (at: P, w: number, d: number) => box(at, [w, d, 0.12], FLOOR);
const bar = (w: number, h: number, fill: string, x = 0, y = 0) =>
  s("rect", { x, y, width: w, height: h, rx: 2, fill, stroke: "none" });

/** A sheet of what is owed: the billing side of every drawing. */
const bill = (at: P, color: string) =>
  panel(
    at,
    1.2,
    1.6,
    PLAIN,
    s(
      "g",
      { transform: `translate(${0.16 * UNIT} ${0.2 * UNIT})` },
      bar(22, 6, color),
      ...[0, 1, 2].map((i) =>
        s("line", {
          x1: 0,
          x2: 0.88 * UNIT,
          y1: 20 + i * 11,
          y2: 20 + i * 11,
          stroke: "var(--ring)",
        }),
      ),
      bar(18, 6, color, 0.88 * UNIT - 18, 54),
    ),
  );

/** The parcel a product is: what is sold stands in it. */
function parcel(at: P, size: number, inside: Node, tone: Tone = PLAIN) {
  const [x, y, z] = at;
  const [X, Y, h] = [x + size, y + size, z + size * 0.55];
  const face = (fill: string, points: P[]) =>
    s("polygon", { fill, points: poly(points), stroke: tone.stroke });
  return s(
    "g",
    {},
    face(tone.right, [
      [x, y, z],
      [X, y, z],
      [X, y, h],
      [x, y, h],
    ]),
    face(tone.left, [
      [x, y, z],
      [x, Y, z],
      [x, Y, h],
      [x, y, h],
    ]),
    inside,
    face(tone.left, [
      [x, Y, z],
      [X, Y, z],
      [X, Y, h],
      [x, Y, h],
    ]),
    face(tone.right, [
      [X, y, z],
      [X, Y, z],
      [X, Y, h],
      [X, y, h],
    ]),
    // The flaps, open to the two sides one sees.
    face(tone.top, [
      [x, Y, h],
      [X, Y, h],
      [X, Y + 0.34, h - 0.16],
      [x, Y + 0.34, h - 0.16],
    ]),
    face(tone.top, [
      [X, y, h],
      [X, Y, h],
      [X + 0.34, Y, h - 0.16],
      [X + 0.34, y, h - 0.16],
    ]),
  );
}

const cube = (at: P, size: number, tone: Tone, ...on: Node[]) =>
  box(at, [size, size, size], tone, ...on);

const SETUP: Record<StepName | "ready", () => SVGElement> = {
  brand: () =>
    scene(
      pad([0.4, 0.6, 0], 2.8, 2.6),
      panel(
        [0.7, 1.2, 0.12],
        2.2,
        1.55,
        PLAIN,
        bar(2.2 * UNIT, 13, "var(--iso-right)"),
        ...[0, 1, 2].map((i) =>
          s("circle", {
            cx: 9 + i * 8,
            cy: 6.5,
            r: 1.8,
            fill: "var(--ring)",
            stroke: "none",
          }),
        ),
        bar(26, 26, "var(--info)", 14, 26),
        bar(46, 6, "var(--muted-foreground)", 50, 28),
        bar(30, 5, "var(--ring)", 50, 41),
        bar(34, 11, "var(--info)", 14, 62),
      ),
      ...["--chart-1", "--chart-3", "--chart-4"].map((c, i) => {
        const tile = box(
          [0.75 + i * 0.75, 2.35, 0.12],
          [0.5, 0.5, 0.14],
          tint(`var(${c})`),
        );
        return i ? tile : moving("bob", tile);
      }),
    ),

  zone: () =>
    scene(
      ...(
        [
          [0.55, 2.75],
          [1.8, 2.95],
          [2.95, 2.15],
        ] as const
      ).map(([x, y]) =>
        moving(
          "march",
          line(
            [
              [1.8, 1.1, 0],
              [x, y, 0],
            ],
            { "stroke-dasharray": "4 4", stroke: "var(--info)" },
          ),
        ),
      ),
      box([1.1, 0.4, 0], [1.4, 1.4, 0.3], FLOOR),
      globe([1.8, 1.1, 0.3], 0.62, {
        ...PLAIN,
        stroke: "var(--muted-foreground)",
      }),
      cube([2.65, 1.85, 0], 0.6, PLAIN),
      cube([0.25, 2.45, 0], 0.6, PLAIN),
      moving("bob", cube([1.5, 2.65, 0], 0.6, INFO)),
    ),

  ip: () =>
    scene(
      pad([0.55, 0.2, 0], 1.9, 1.6),
      server([0.75, 0.4, 0.12], 3, ["var(--success)", null, "var(--success)"]),
      ...([0, 1, 2] as const).map((i) =>
        line(
          [
            [1.5, 1.6, 0],
            [0.75 + i * 1.05, 2.6, 0],
          ],
          {
            "stroke-dasharray": "4 4",
            stroke: i === 1 ? "var(--info)" : "var(--ring)",
          },
        ),
      ),
      ...([0, 1, 2] as const).map((i) => {
        const tone = i === 1 ? INFO : PLAIN;
        const plate = panel(
          [0.3 + i * 1.05, 2.6, 0],
          0.9,
          0.5,
          tone,
          ...[0, 1, 2, 3].map((n) =>
            bar(
              7,
              7,
              i === 1 ? "var(--info)" : "var(--ring)",
              7 + n * 9.5,
              10.5,
            ),
          ),
        );
        return i === 1 ? moving("bob", plate) : plate;
      }),
    ),

  email: () => {
    const [w, h] = [2 * UNIT, 1.3 * UNIT];
    return scene(
      pad([0.5, 1.2, 0], 2.6, 1.3),
      moving(
        "march",
        line(
          [
            [0.2, 0.5, 0],
            [1.7, 0.5, 0],
            [1.7, 1.2, 0],
          ],
          { "stroke-dasharray": "4 4", stroke: "var(--info)" },
        ),
      ),
      moving(
        "bob",
        panel(
          [0.8, 1.75, 0.3],
          2,
          1.3,
          INFO,
          s("path", {
            fill: "none",
            stroke: "var(--info)",
            d: `M0 ${h}L${w * 0.4} ${h * 0.48}M${w} ${h}L${w * 0.6} ${h * 0.48}`,
          }),
          s("path", {
            fill: "var(--info)",
            stroke: "var(--info)",
            d: `M0 0L${w / 2} ${h * 0.6}L${w} 0Z`,
          }),
        ),
      ),
    );
  },

  backup: () =>
    scene(
      box([0.6, 0.6, 0], [2.4, 2.4, 0.14], FLOOR),
      tube([1.8, 1.8, 0.14], 0.8, 0.85, PLAIN, 2),
      ...(
        [
          [1.45, 2.15],
          [2.15, 2.15],
          [2.15, 1.45],
        ] as const
      ).map(([x, y]) =>
        line(
          [
            [x, y, 1.05],
            [x, y, 1.75],
          ],
          { "stroke-dasharray": "3 4", stroke: "var(--info)" },
        ),
      ),
      moving("drop", cube([1.45, 1.45, 1.1], 0.7, INFO)),
    ),

  product: () =>
    scene(
      pad([0.5, 0.5, 0], 2.6, 2.6),
      parcel(
        [0.95, 0.95, 0.12],
        1.6,
        moving("bob", cube([1.35, 1.35, 0.55], 0.8, INFO)),
      ),
    ),

  billing: () => cable("apart"),

  ready: () =>
    scene(
      moving(
        "wave",
        s("polygon", {
          fill: "none",
          stroke: "var(--success)",
          points: poly([
            [0.8, 0.8, 0],
            [2.8, 0.8, 0],
            [2.8, 2.8, 0],
            [0.8, 2.8, 0],
          ]),
        }),
      ),
      box([0.8, 0.8, 0], [2, 2, 0.2], FLOOR),
      box([1.1, 1.1, 0.2], [1.4, 1.4, 0.2], PLAIN),
      moving(
        "bob",
        cube(
          [1.35, 1.35, 0.5],
          0.9,
          GOOD,
          iconOn("left", [1.55, 2.25, 1.2], "check", 0.5, "var(--success)"),
        ),
      ),
    ),
};
export const setupArt = (step: StepName | "ready") => SETUP[step]();

/** The billing system and the server, and how far the cable between the two has come. */
export function cable(state: "apart" | "joined" | "live") {
  const live = state === "live";
  const color = live ? "var(--success)" : "var(--info)";
  const way: P[] = [
    [1.5, 2.9, 0],
    [2.9, 2.9, 0],
    [2.9, 1.7, 0],
  ];
  return scene(
    pad([0, 2, 0], 1.7, 1.4),
    pad([1.9, 0.1, 0], 1.7, 1.6),
    server([2, 0.35, 0.12], 3, [
      live ? "var(--success)" : null,
      live ? "var(--success)" : null,
      "var(--success)",
    ]),
    bill([0.25, 2.55, 0.12], color),
    state === "apart"
      ? line(way, { "stroke-dasharray": "2 6" })
      : line(way, {
          class: "drawn",
          pathLength: 1,
          stroke: color,
          "stroke-width": 2.5,
        }),
    ...(live
      ? [0, 1, 2].map((n) =>
          moving(
            `packet p${n}`,
            box([1.42, 2.82, 0], [0.16, 0.16, 0.14], tint(color)),
          ),
        )
      : []),
  );
}

export type ProductStep = "sells" | "app" | "size" | "extras" | "name";
/** A product being put together: each step adds its piece. */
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
  const goods = what.managed
    ? s(
        "g",
        {},
        ...(
          [
            [1.2, 1.2],
            [1.85, 1.2],
            [1.2, 1.85],
            [1.85, 1.85],
          ] as const
        ).map(([x, y], i) =>
          cube(
            [x, y, 0.12],
            0.5,
            at > 0 || i < 1 ? INFO : { ...GHOST, stroke: "var(--info)" },
          ),
        ),
      )
    : cube(
        [1.3, 1.3, 0.12],
        1,
        INFO,
        iconOn("left", [1.58, 2.3, 0.88], "box", 0.46, "var(--info)"),
      );
  if (step === "name")
    return scene(
      pad([0.4, 0.4, 0], 2.8, 2.8),
      parcel(
        [0.85, 0.85, 0.12],
        1.7,
        moving(
          "bob",
          cube(
            [1.3, 1.3, 0.5],
            0.85,
            INFO,
            iconOn("left", [1.52, 2.15, 1.15], "box", 0.4, "var(--info)"),
          ),
        ),
      ),
    );
  return scene(
    pad([0.4, 0.4, 0], 2.8, 2.8),
    goods,
    ...(at >= 2
      ? what.sizes.map((size, i) =>
          s(
            "g",
            { class: at === 2 ? `rise b${i}` : "" },
            box(
              [0.7 + i * 0.42, 2.65, 0.12],
              [0.28, 0.28, round(0.2 + size * 1.1)],
              tint(`var(--chart-${[1, 3, 4][i]})`),
            ),
          ),
        )
      : []),
    ...(at >= 3
      ? [
          moving(
            "bob",
            panel(
              [2.35, 2.75, 0.12],
              0.95,
              0.5,
              what.dedicated ? tint("var(--chart-3)") : PLAIN,
              ...[0, 1, 2, 3].map((n) =>
                bar(
                  7,
                  7,
                  what.dedicated ? "var(--chart-3)" : "var(--ring)",
                  8 + n * 10,
                  10.5,
                ),
              ),
            ),
          ),
        ]
      : []),
  );
}

/** A service on its way: it lands on its server, again and again until it is there. */
export const landing = () =>
  scene(
    pad([0.7, 0.7, 0], 2.2, 2),
    server([1, 1.05, 0.12], 2, ["var(--success)", "var(--info)"]),
    moving("drop", cube([1.42, 1.32, 1.1], 0.66, INFO)),
  );

/* Drawings of what there is: each piece stands for something of the person's own. */
const AMBER = tint("var(--warning)");
const RED = tint("var(--destructive)");
export type Look = "active" | "coming" | "stopped" | "failed";
const LOOKS: Record<Look, Tone> = {
  active: INFO,
  coming: { ...GHOST, stroke: "var(--info)" },
  stopped: AMBER,
  failed: { ...GHOST, stroke: "var(--destructive)" },
};
/** The colour a number of the drawing beside it stands for. */
export const swatch = (look: Look) =>
  still(
    { at: [0, 0, 0], size: [1, 1, 1] },
    0.22,
    cube([0, 0, 0], 1, LOOKS[look]),
  );

/** As many cubes as one looks at: past these each stands for more than one. */
const SEEN = 25;
/** Every service on the machine it runs on, a cube each. */
export function fleet(counts: [Look, number][]) {
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  const share = Math.max(1, total / SEEN);
  // Whatever there is of a kind is seen, however few they are.
  const cubes = counts
    .flatMap(([look, n]) =>
      Array.from(
        { length: n && Math.max(1, Math.floor(n / share)) },
        () => look,
      ),
    )
    .slice(0, SEEN);
  const side = Math.max(3, Math.ceil(Math.sqrt(cubes.length)));
  const [step, size] = [3 / side, 2.1 / side];
  const places = Array.from({ length: side * side }, (_, i) => ({
    look: cubes[i],
    x: 0.3 + (i % side) * step + (step - size) / 2,
    y: 0.3 + Math.floor(i / side) * step + (step - size) / 2,
  }));
  const H = 0.55;
  return scene(
    box(
      [0, 0, 0],
      [3.6, 3.6, H],
      PLAIN,
      ...[0, 1].map((n) =>
        text(
          "left",
          [0.3, 3.6, 0.36 - n * 0.16],
          [1.1 - n * 0.3],
          "var(--ring)",
        ),
      ),
      on(
        "left",
        [2.75, 3.6, H / 2],
        ...["var(--success)", "var(--success)", "var(--ring)"].map((fill, i) =>
          moving(
            i ? "" : "blink",
            s("circle", { cx: i * 13, r: 3, fill, stroke: "none" }),
          ),
        ),
      ),
    ),
    ...places.map(({ look, x, y }) =>
      look
        ? look === "coming"
          ? moving("drop", cube([x, y, H], size, LOOKS.coming))
          : cube([x, y, H], size, LOOKS[look])
        : box([x, y, H], [size, size, 0], {
            ...GHOST,
            stroke: "var(--border)",
          }),
    ),
  );
}

/** A server, and how much of it is sold: its units fill from below. */
export function rack(sold: number | null, look: "on" | "off" | "refused") {
  const units = 5;
  const full = sold === null ? 0 : Math.ceil(Math.min(1, sold) * units);
  const light = {
    on: "var(--success)",
    off: "var(--destructive)",
    refused: "var(--warning)",
  }[look];
  const tone = sold !== null && sold > 1 ? RED : INFO;
  return still(
    { at: [0, 0, 0], size: [1.9, 1.6, units * 0.46 + 0.1] },
    0.62,
    pad([0, 0, 0], 1.9, 1.6),
    ...Array.from({ length: units }, (_, i) =>
      server(
        [0.2, 0.2, 0.12 + i * 0.46],
        1,
        [i === units - 1 || (look === "on" && i < full) ? light : null],
        i < full ? tone : look === "off" ? { ...PLAIN, dash: "4 4" } : PLAIN,
      ),
    ),
  );
}

/** What a product gives, at its size beside the biggest one: vCPU, memory and disk. */
export function goods(managed: boolean, sizes: number[], onSale: boolean) {
  const tone = onSale ? INFO : { ...GHOST, stroke: "var(--ring)" };
  return still(
    { at: [0, 0, 0], size: [2, 2.3, 1.1] },
    0.5,
    pad([0, 0, 0], 2, 2.3),
    ...(managed
      ? [
          [0.25, 0.2],
          [0.8, 0.2],
          [0.25, 0.75],
          [0.8, 0.75],
        ].map(([x, y]) => cube([x, y, 0.12], 0.44, tone))
      : [cube([0.3, 0.25, 0.12], 0.9, tone)]),
    ...sizes.map((size, i) =>
      box(
        [0.3 + i * 0.52, 1.8, 0.12],
        [0.28, 0.28, round(0.12 + size * 0.75)],
        onSale ? tint(`var(--chart-${[1, 3, 4][i]})`) : PLAIN,
      ),
    ),
  );
}

/** One service on its server, in the state it is in. */
export function standingArt(look: Look, managed: boolean) {
  const tone = LOOKS[look];
  const light = {
    active: "var(--success)",
    coming: "var(--info)",
    stopped: "var(--warning)",
    failed: "var(--destructive)",
  }[look];
  return scene(
    pad([0.4, 0.4, 0], 2.8, 2.6),
    s(
      "g",
      {},
      box([0.8, 0.8, 0.12], [2, 1.8, 0.5], PLAIN),
      text("left", [1, 2.6, 0.38], [0.8]),
      on(
        "left",
        [2.5, 2.6, 0.38],
        moving("blink", s("circle", { r: 3.2, fill: light, stroke: "none" })),
      ),
    ),
    ...(managed
      ? [
          [1.05, 0.95],
          [1.85, 0.95],
          [1.05, 1.75],
          [1.85, 1.75],
        ].map(([x, y]) => cube([x, y, 0.62], 0.6, tone))
      : [
          cube(
            [1.3, 1.2, 0.62],
            1,
            tone,
            iconOn(
              "left",
              [1.55, 2.2, 1.4],
              look === "stopped"
                ? "pause"
                : look === "failed"
                  ? "circle-x"
                  : "box",
              0.5,
              tone.stroke,
            ),
          ),
        ]),
  );
}

/** Somebody, and a cube for each thing they have. */
export function owner(looks: Look[]) {
  const places = [
    [0.55, 2.35],
    [1.45, 2.35],
    [2.35, 2.35],
    [2.35, 1.45],
    [2.35, 0.55],
  ];
  return scene(
    pad([0.3, 0.3, 0], 3, 3),
    tube([1.35, 1.35, 0.12], 0.62, 0.1, PLAIN),
    person([1.35, 1.35, 0.22], INFO),
    ...places.map(([x, y], i) =>
      looks[i]
        ? cube([x, y, 0.12], 0.6, LOOKS[looks[i]])
        : box([x, y, 0.12], [0.6, 0.6, 0], {
            ...GHOST,
            stroke: "var(--border)",
          }),
    ),
  );
}

/** The logs, and the line one is after. */
export const searching = () =>
  scene(
    pad([0.4, 0.3, 0], 2.8, 2.9),
    ...[0, 1, 2].map((i) =>
      panel(
        [0.75 + i * 0.3, 0.7 + i * 0.75, 0.12],
        1.7,
        1.6,
        PLAIN,
        ...(i === 2
          ? [0, 1, 2, 3, 4, 5].map((n) =>
              s("line", {
                x1: 12,
                x2: 44 + ((n * 23) % 36),
                y1: 15 + n * 12,
                y2: 15 + n * 12,
                stroke: n === 3 ? "var(--info)" : "var(--ring)",
                "stroke-width": n === 3 ? 4 : 1.5,
              }),
            )
          : []),
      ),
    ),
    moving(
      "scan",
      on(
        "left",
        [2.35, 2.75, 0.95],
        s("line", {
          x1: 17,
          y1: 17,
          x2: 38,
          y2: 38,
          stroke: "var(--info)",
          "stroke-width": 5,
        }),
        s("circle", {
          r: 24,
          fill: "color-mix(in srgb, var(--info) 14%, transparent)",
          stroke: "var(--info)",
          "stroke-width": 2.5,
        }),
      ),
    ),
  );

/* Outline drawings: what an empty place is waiting for. No two alike. */
const sketch = (shapes: Shape[], ...children: Node[]) =>
  draw("sketch", shapes, 0.62, ...children);
const area = (w: number, d: number, h: number): Shape[] => [
  { at: [0, 0, 0], size: [w, d, h] },
];
const slab = (at: P, w: number, d: number) => box(at, [w, d, 0.1], LINE);
const dashed = (points: P[]) =>
  line(points, { stroke: "currentColor", "stroke-dasharray": "4 4" });
const sign = (at: P, name: IconName, size = 0.8, tone: Tone = LINE) =>
  box(
    at,
    [size, 0.1, size],
    tone,
    iconOn(
      "left",
      [at[0] + size * 0.2, at[1] + 0.1, at[2] + size * 0.8],
      name,
      size * 0.6,
    ),
  );
const lens = (at: P, r = 0.42) =>
  on(
    "left",
    at,
    s("line", {
      x1: r * UNIT * 0.72,
      y1: r * UNIT * 0.72,
      x2: r * UNIT * 1.7,
      y2: r * UNIT * 1.7,
      "stroke-width": 4,
    }),
    s("circle", { r: r * UNIT, fill: "var(--background)" }),
  );

const SKETCHES = {
  customers: () =>
    sketch(
      area(3, 1.6, 1.3),
      slab([0, 0, 0], 3, 1.6),
      person([0.6, 0.7, 0.1], GHOST),
      person([2.3, 0.7, 0.1], GHOST),
      person([1.45, 0.9, 0.1], LINE),
    ),
  services: () =>
    sketch(
      area(3, 1.7, 1.2),
      slab([0, 0, 0], 3, 1.7),
      cube([0.35, 0.4, 0.1], 0.75, LINE),
      cube([1.3, 0.5, 0.1], 0.7, GHOST),
      cube([2.15, 0.5, 0.1], 0.7, GHOST),
    ),
  match: () =>
    sketch(
      area(2.6, 2, 1.3),
      ...[0, 1, 2].map((i) => slab([0.2, 0.2, i * 0.34], 1.9, 1.4)),
      lens([1.5, 1.7, 0.95]),
    ),
  products: () =>
    sketch(
      area(2.4, 2.4, 1.5),
      parcel([0.4, 0.4, 0], 1.6, cube([0.8, 0.8, 0.6], 0.8, GHOST), LINE),
    ),
  servers: () =>
    sketch(
      area(2.4, 2, 1.6),
      slab([0, 0, 0], 2.4, 2),
      server([0.45, 0.4, 0.1], 1, [], LINE),
      server([0.45, 0.4, 0.62], 2, [], GHOST),
    ),
  addresses: () =>
    sketch(
      area(3, 2.6, 1.3),
      server([0.7, 0, 0], 2, [], LINE),
      ...[0, 1, 2].map((i) =>
        dashed([
          [1.4, 1.2, 0],
          [0.45 + i, 2.1, 0],
        ]),
      ),
      ...[0, 1, 2].map((i) =>
        panel([0.05 + i, 2.1, 0], 0.8, 0.46, i ? GHOST : LINE),
      ),
    ),
  integrations: () =>
    sketch(
      area(3.4, 3, 1.4),
      server([1.9, 0, 0], 3, [], LINE),
      dashed([
        [1.3, 2.5, 0],
        [2.6, 2.5, 0],
        [2.6, 1.3, 0],
      ]),
      box(
        [0.1, 2.2, 0],
        [1.1, 0.1, 1.4],
        LINE,
        iconOn("left", [0.35, 2.3, 1.1], "receipt", 0.6),
      ),
    ),
  requests: () =>
    sketch(
      area(2.6, 2, 1.4),
      box([0.3, 0.3, 0], [2, 1.4, 0.4], LINE),
      box([0.6, 0.55, 0.4], [1.4, 0.9, 0], LINE),
      box([0.75, 0.65, 0.85], [1.1, 0.7, 0], GHOST),
      box([0.75, 0.65, 1.15], [1.1, 0.7, 0], GHOST),
    ),
  log: () =>
    sketch(
      area(2.2, 1.4, 1.7),
      slab([0, 0, 0], 2.2, 1.4),
      panel(
        [0.45, 0.6, 0.1],
        1.2,
        1.5,
        LINE,
        ...[0, 1, 2, 3].map((i) =>
          s("line", {
            x1: 12,
            x2: i === 3 ? 36 : 54,
            y1: 20 + i * 15,
            y2: 20 + i * 15,
            "stroke-dasharray": i ? "4 4" : undefined,
          }),
        ),
      ),
    ),
  history: () =>
    sketch(
      area(2.6, 1.6, 1.3),
      slab([0, 0, 0], 2.6, 1.6),
      sign([0.35, 0.6, 0.1], "clock", 1),
      panel([1.6, 0.8, 0.1], 0.8, 0.46, GHOST),
    ),
  nobody: () =>
    sketch(
      area(2.8, 2, 1.4),
      slab([0, 0, 0], 2.8, 1.8),
      person([0.75, 0.8, 0.1], GHOST),
      sign([1.45, 0.9, 0.1], "file-text", 1),
    ),
  calm: () =>
    sketch(
      area(2.6, 2, 1.5),
      slab([0, 0, 0], 2.6, 2),
      server([0.3, 0.3, 0.1], 3, [], LINE),
      sign([1.55, 1.45, 0.1], "check", 0.85),
    ),
} satisfies Record<string, () => SVGElement>;
export type SketchName = keyof typeof SKETCHES;
export const sketchOf = (name: SketchName) => SKETCHES[name]();
