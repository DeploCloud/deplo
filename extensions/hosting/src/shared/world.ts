import type { StepName } from "../staff/overview";
import { type Look, LOOKS } from "./art";
import {
  address,
  crate,
  cylinder,
  DASH,
  draw,
  envelope,
  face,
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
  spot,
  tile,
  tinted,
  words,
} from "./flat";

/** How far a piece of the business is. */
export type Standing = "done" | "now" | "todo";

const PENS: Record<Standing, Pen & { ink: string }> = {
  done: { ink: INK.text, fill: INK.fill },
  now: { ink: INFO, fill: tinted(INFO) },
  todo: { ink: INK.line, fill: INK.page, dash: DASH },
};
const FOOT = 312;
const WIRE = 240;
const SIDE = 5;

/** The bays of the server: as many tiles as services, in proportion once they are more than it holds. */
export function bays(counts: [Look, number][]): Look[] {
  const all = SIDE * SIDE;
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  // Whatever there is of a kind is seen, however few they are: a bay each is kept for that.
  const share = total > all ? total / (all - counts.length) : 1;
  return counts.flatMap(([look, n]) =>
    Array.from({ length: n && Math.max(1, Math.floor(n / share)) }, () => look),
  );
}

/**
 * The whole business in one picture: a customer orders, the billing system tells Deplo, the service lands on a server
 * with its address and its backup, and an email goes back. Each piece is a step of the setup, and opens it.
 */
export function world(
  of: Record<StepName, Standing>,
  {
    at,
    go,
    counts = [],
  }: {
    at?: StepName;
    go?: (step: StepName) => unknown;
    counts?: [Look, number][];
  } = {},
) {
  const piece = (step: StepName, ...parts: Parameters<typeof group>) => {
    const node = s("g", { class: go ? "piece" : undefined }, ...parts);
    if (go) node.onclick = () => go(step);
    return node;
  };
  const pen = (step: StepName) => PENS[of[step]];
  /** What is ready, while the rest is being made. */
  const ready = (step: StepName, x: number, y: number) =>
    at && of[step] === "done" && mark(x, y, "check", LIVE, 8);
  const now = (step: StepName, ...parts: Parameters<typeof group>) =>
    of[step] === "now" ? moving("bob", ...parts) : group(...parts);

  const joined = of.billing === "done";
  const live = joined && of.product === "done";
  const { ink: brand, dash } = pen("brand");
  const zone = pen("zone");
  const ip = pen("ip");
  const tiles = bays(counts);

  const node = draw(
    "world",
    [0, 0, 1080, 340],
    1,
    line(`M14 ${FOOT}H1066`, INK.faint),

    // The customer, and the email that reaches them.
    face(80, 76, 30, { ink: INK.text }),
    piece(
      "email",
      line(
        "M116 76H196M288 76C330 76 330 112 368 112",
        pen("email").ink,
        "0.1 7",
      ),
      line("M124 70l-7 6l7 6", pen("email").ink),
      now("email", envelope(202, 48, 84, 56, pen("email"))),
      ready("email", 286, 48),
    ),

    piece(
      "billing",
      line(`M80 112V164`, INK.line, "0.1 7"),
      joined
        ? group(
            line(`M130 ${WIRE}H368`, live ? LIVE : INK.text),
            plug(233, WIRE, 1, { ink: LIVE, fill: tinted(LIVE) }),
            plug(265, WIRE, -1, { ink: LIVE, fill: tinted(LIVE) }),
          )
        : group(
            line(`M130 ${WIRE}H200`, pen("billing").ink),
            now(
              "billing",
              plug(200, WIRE, 1, {
                ...pen("billing"),
                dash: undefined,
                prongs: true,
              }),
            ),
            line(`M296 ${WIRE}H368`, INK.line),
            plug(296, WIRE, -1),
          ),
      receipt(
        30,
        172,
        100,
        FOOT - 172,
        pen("billing"),
        of.billing === "todo" ? INK.line : pen("billing").ink,
      ),
      ready("billing", 130, 172),
    ),

    // What the customer sees: the panel, with its brand and its address.
    piece(
      "brand",
      plate(484, 270, 48, 34, { q: 0, ink: INK.line }),
      plate(446, 304, 124, 8, { q: 4, ink: INK.line }),
      plate(368, 56, 280, 218, { ink: brand, dash, q: 10 }),
      line(`M368 86H648`, brand, dash),
      ...range(3).map((i) => spot(384 + i * 9, 71, 2.4, INK.line)),
      now("brand", tile(428, 140, 68, "layers", pen("brand"))),
      words(480, 122, 112, of.brand === "todo" ? INK.line : INK.strong, 7),
      words(480, 140, 78, INK.line, 4),
      plate(480, 154, 62, 18, {
        q: 6,
        ink: "none",
        fill: of.brand === "todo" ? INK.faint : brand,
      }),
      ...range(3).map((i) =>
        group(
          plate(390 + i * 80, 200, 72, 52, { ink: INK.faint, fill: INK.page }),
          words(400 + i * 80, 218, 34, INK.line, 3.5),
          words(400 + i * 80, 232, 46, INK.faint, 3.5),
        ),
      ),
      ready("brand", 648, 274),
    ),
    piece(
      "zone",
      plate(424, 62, 194, 18, { ...zone, q: 9 }),
      glyph("globe", 436, 71, 11, zone.ink),
      words(448, 71, 56, of.zone === "todo" ? INK.line : zone.ink, 3.5),
      words(508, 71, 78, INK.line, 3.5),
      ready("zone", 618, 62),
    ),

    // The server: a bay for each service, and on it the product being sold.
    line(`M648 ${WIRE}H742`, live ? LIVE : INK.line),
    ...(live
      ? range(4).map((n) => moving(`order p${n}`, spot(130, WIRE, 4, LIVE)))
      : []),
    piece(
      "product",
      plate(742, 112, 176, FOOT - 112, { ink: INK.text, q: 10 }),
      words(760, 129, 40, INK.line, 3.5),
      ...range(3).map((i) =>
        moving(
          `blink b${i}`,
          spot(878 + i * 11, 129, 2.4, counts.length ? LIVE : INK.line),
        ),
      ),
      ...range(SIDE * SIDE).map((i) => {
        const look = tiles[i];
        const bay = plate(
          761 + (i % SIDE) * 29,
          146 + Math.floor(i / SIDE) * 31,
          22,
          22,
          look
            ? { ...LOOKS[look], q: 5 }
            : { ink: INK.faint, fill: INK.page, q: 5 },
        );
        return look === "coming" ? moving("blink", bay) : bay;
      }),
      now("product", crate(830, 111, 62, "box", pen("product"))),
      ready("product", 861, 58),
    ),
    piece(
      "ip",
      line(
        "M918 174H946M946 126V222M946 126H966M946 174H966M946 222H966",
        ip.ink,
        ip.dash,
      ),
      now("ip", address(966, 114, 98, ip)),
      address(966, 162, 98, of.ip === "todo" ? ip : { ink: INK.line }),
      address(966, 210, 98, of.ip === "todo" ? ip : { ink: INK.line }),
      ready("ip", 1062, 114),
    ),
    piece(
      "backup",
      line("M918 284H966M959 278l7 6l-7 6", pen("backup").ink, DASH),
      now("backup", cylinder(1015, FOOT, 70, 62, pen("backup"), 2)),
      ready("backup", 1050, 256),
    ),
  );
  if (at) node.setAttribute("data-at", at);
  return node;
}
