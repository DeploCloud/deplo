/* eslint-disable react/display-name -- a painter returns SVG for a face, it is not a component */
import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Pulse } from "@/components/motion/pulse";
import type { Messages } from "@/lib/i18n/catalog";
import { cn } from "@/lib/utils";

/** A point on the drawing: steps right, steps up from the ground. */
export type P = [number, number];
type Bounds = { x: number; y: number; w: number; h: number };

/** One piece of a drawing. A higher layer hides the lines of the lower ones behind its `shape`. */
export type Part = {
  el: React.ReactNode;
  box: Bounds;
  shape?: React.ReactNode;
  layer: 0 | 1 | 2;
};

const STEP = 48;
/** The height wires, dials and timelines run at, above the ground. */
const MID = 34;
const SCALE = 0.6;
const DASH = "3 4";

export const X = (s: number, z = 0): P => [s, z];

const r2 = (n: number) => Math.round(n * 100) / 100;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const pt = ([x, z]: P): [number, number] => [r2(x * STEP), r2(-z * STEP)];

/** What a face shows: an icon, or a drawing in its own w by h px. */
export type Paint = LucideIcon | ((w: number, h: number) => React.ReactNode);
type Area = { x: number; y: number; w: number; h: number };
export type Body = (a: Area) => React.ReactNode;

function iconIn(Icon: LucideIcon, a: Area, s = 0.62) {
  const g = r2(Math.min(a.w, a.h) * s);
  return (
    <Icon
      x={r2(a.x + (a.w - g) / 2)}
      y={r2(a.y + (a.h - g) / 2)}
      width={g}
      height={g}
      strokeWidth={r2(36 / g)}
      strokeDasharray="none"
      overflow="visible"
    />
  );
}

const paintFace = (p: Paint, w: number, h: number) =>
  typeof p === "function"
    ? (p as (w: number, h: number) => React.ReactNode)(w, h)
    : iconIn(p, { x: 0, y: 0, w, h });

const WIDTHS = [0.72, 0.5, 0.64, 0.38, 0.58, 0.46];

/** Lines of text. */
export const rows =
  (n: number, ghost = false): Body =>
  (a) =>
    range(n).map((i) => (
      <path
        key={i}
        strokeDasharray={ghost ? DASH : undefined}
        d={`M${r2(a.x)} ${r2(a.y + ((i + 1) * a.h) / (n + 1))}h${r2(a.w * WIDTHS[i % 6])}`}
      />
    ));

/** A line chart; values run 0 (bottom) to 1 (top). */
export const chart =
  (ys: number[], ghost = false): Body =>
  (a) => (
    <polyline
      strokeDasharray={ghost ? DASH : undefined}
      points={ys
        .map(
          (v, i) =>
            `${r2(a.x + (i * a.w) / (ys.length - 1))},${r2(a.y + a.h * (1 - v))}`,
        )
        .join(" ")}
    />
  );

/** Bars standing on the bottom of the area. */
export const bars =
  (vals: number[], ghost = false): Body =>
  (a) => {
    const step = a.w / vals.length;
    return vals.map((v, i) => (
      <rect
        key={i}
        strokeDasharray={ghost ? DASH : undefined}
        x={r2(a.x + i * step + step * 0.2)}
        y={r2(a.y + a.h * (1 - v))}
        width={r2(step * 0.6)}
        height={r2(a.h * v)}
      />
    ));
  };

/** A prompt, then output lines. */
export const term =
  (n: number): Body =>
  (a) => {
    const y = a.y + a.h / (n + 1.5);
    return (
      <>
        <path
          d={`M${r2(a.x)} ${r2(y - 3)}l3.5 3-3.5 3M${r2(a.x + 6)} ${r2(y + 3)}h6`}
        />
        {rows(n)({ ...a, y: a.y + a.h / (n + 1.5), h: a.h - a.h / (n + 1.5) })}
      </>
    );
  };

/** NAME = value rows; a secret shows its value as dots. */
export const pairs =
  (n: number, secret = false, ghost = false): Body =>
  (a) =>
    range(n).map((i) => {
      const y = r2(a.y + ((i + 1) * a.h) / (n + 1));
      const vx = a.x + a.w * 0.42;
      return (
        <g key={i} strokeDasharray={ghost ? DASH : undefined}>
          <path d={`M${r2(a.x)} ${y}h${r2(a.w * (0.2 + (i % 2) * 0.08))}`} />
          {secret ? (
            range(4).map((j) => (
              <circle
                key={j}
                cx={r2(vx + j * 5)}
                cy={y}
                r={1.2}
                strokeDasharray="none"
              />
            ))
          ) : (
            <path
              d={`M${r2(vx)} ${y}h${r2(a.w * WIDTHS[(i + 2) % 6] * 0.8)}`}
            />
          )}
        </g>
      );
    });

/** Code between braces. */
export const code =
  (n: number): Body =>
  (a) => (
    <>
      <path
        d={`M${r2(a.x + 4)} ${r2(a.y)}q-3 0-3 3v${r2(a.h / 2 - 5)}l-2 2 2 2v${r2(a.h / 2 - 5)}q0 3 3 3M${r2(a.x + a.w - 4)} ${r2(a.y)}q3 0 3 3v${r2(a.h / 2 - 5)}l2 2-2 2v${r2(a.h / 2 - 5)}q0 3-3 3`}
      />
      {rows(n)({ x: a.x + 9, y: a.y, w: a.w - 18, h: a.h })}
    </>
  );

/** An icon in the middle of the area. */
export const icon =
  (Icon: LucideIcon, s = 0.62): Body =>
  (a) =>
    iconIn(Icon, a, s);

/** Two bodies side by side. */
export const split =
  (left: Body, right: Body): Body =>
  (a) => (
    <>
      {left({ ...a, w: a.w * 0.42 })}
      {right({ ...a, x: a.x + a.w * 0.5, w: a.w * 0.5 })}
    </>
  );

/** A window: title bar with three dots, `body` below it. */
export const win =
  (body?: Body): Paint =>
  (w, h) => (
    <>
      <path d={`M0 16H${r2(w)}`} />
      {range(3).map((i) => (
        <circle key={i} cx={10 + i * 7} cy={8} r={1.6} strokeDasharray="none" />
      ))}
      {body?.({ x: w * 0.13, y: 20, w: w * 0.74, h: h - 26 })}
    </>
  );

/** A face with a margin round `body`. */
export const bare =
  (body: Body): Paint =>
  (w, h) =>
    body({ x: w * 0.14, y: h * 0.14, w: w * 0.72, h: h * 0.72 });

type Opt = { ghost?: boolean };

/** A flat piece from its own SVG, `w` by `h` px, standing with the middle of its foot on `at`. */
export function piece(
  at: P,
  w: number,
  h: number,
  el: React.ReactNode,
  shape?: React.ReactNode,
  { ghost }: Opt = {},
): Part {
  const [cx, cy] = pt(at);
  const x = r2(cx - w / 2);
  const y = r2(cy - h);
  const move = `translate(${x} ${y})`;
  return {
    layer: 1,
    box: { x, y, w, h },
    shape: shape && <g transform={move}>{shape}</g>,
    el: (
      <g transform={move} strokeDasharray={ghost ? DASH : undefined}>
        {el}
      </g>
    ),
  };
}

/** A rounded box, dashed when it is not there yet. */
export function box(
  at: P,
  w: number,
  h: number,
  face?: Paint,
  { q = 8, ...o }: Opt & { q?: number } = {},
): Part {
  const edge = <rect width={w} height={h} rx={q} />;
  return piece(
    at,
    w,
    h,
    <>
      {edge}
      {face && paintFace(face, w, h)}
    </>,
    edge,
    o,
  );
}

/** Moves a part to the front, so it hides what stands behind it. */
export const front = (p: Part): Part => ({ ...p, layer: 2 });
/** Moves a part behind everything. */
export const back = (p: Part): Part => ({ ...p, layer: 0 });

/** A deployed App: a browser window. */
export const app = (at: P, o: Opt & { body?: Body } = {}) =>
  box(at, 100, 74, win(o.body ?? rows(2)), o);

/** A crate with a strip of tape on its lid, an icon on its front. */
export const crate = (
  at: P,
  o: Opt & { icon?: LucideIcon; w?: number; h?: number } = {},
) =>
  box(
    at,
    o.w ?? 76,
    o.h ?? 66,
    (w, h) => (
      <>
        <path d={`M0 ${r2(h * 0.26)}H${w}`} />
        {o.icon ? (
          iconIn(o.icon, { x: 0, y: h * 0.26, w, h: h * 0.74 }, 0.62)
        ) : (
          <path
            d={`M${r2(w * 0.4)} ${r2(h * 0.26)}v${r2(h * 0.24)}h${r2(w * 0.2)}v-${r2(h * 0.24)}`}
          />
        )}
      </>
    ),
    { ghost: o.ghost, q: 7 },
  );

/** A server: a case with its bays, each with a light and a slot. */
export const server = (at: P, o: Opt & { units?: number } = {}) => {
  const units = o.units ?? 3;
  return box(
    at,
    80,
    units * 24 + 8,
    (w: number) =>
      range(units).map((i) => (
        <g key={i} transform={`translate(8 ${8 + i * 24})`}>
          <rect width={w - 16} height={16} rx={4} />
          <circle cx={10} cy={8} r={1.8} strokeDasharray="none" />
          <path d={`M20 8H${w - 34}`} />
        </g>
      )),
    { ghost: o.ghost, q: 8 },
  );
};

/** A panel on the wall or on a desk: `at` is its left foot. */
export function panel(
  [x, z]: P,
  face: Paint,
  o: Opt & { w?: number; h?: number; q?: number } = {},
) {
  const w = r2((o.w ?? 1.5) * 64);
  const h = r2((o.h ?? 1.05) * 64);
  return box([x + w / 2 / STEP, z], w, h, face, o);
}

/** A tile with an icon on it. */
export const sign = (at: P, Icon: LucideIcon, o: Opt & { s?: number } = {}) =>
  panel(at, bare(icon(Icon, 0.84)), {
    ghost: o.ghost,
    w: o.s ?? 0.95,
    h: o.s ?? 0.95,
    q: 12,
  });

/** A phone, `body` on its screen. */
export const phone = (at: P, body: Body, o: Opt = {}) =>
  panel(
    at,
    (w, h) => (
      <>
        <path
          d={`M${r2(w * 0.38)} 8h${r2(w * 0.24)}M${r2(w * 0.34)} ${h - 7}h${r2(w * 0.32)}`}
        />
        {body({ x: w * 0.18, y: h * 0.18, w: w * 0.64, h: h * 0.64 })}
      </>
    ),
    { ...o, w: 0.86, h: 1.56, q: 10 },
  );

/** A page with a folded corner, `body` printed on it: `at` is the middle of its foot. */
export const sheet = (
  at: P,
  body: Body,
  o: Opt & { w?: number; h?: number } = {},
) => {
  const w = r2((o.w ?? 1.2) * 60);
  const h = r2((o.h ?? 1.2) * 64);
  const edge = (
    <path
      d={`M${w - 15} 0H7Q0 0 0 7V${h - 7}Q0 ${h} 7 ${h}H${w - 7}Q${w} ${h} ${w} ${h - 7}V15Z`}
    />
  );
  return piece(
    at,
    w,
    h,
    <>
      {edge}
      <path d={`M${w - 15} 0V10q0 5 5 5H${w}`} />
      {body({ x: w * 0.16, y: h * 0.2, w: w * 0.68, h: h * 0.68 })}
    </>,
    edge,
    o,
  );
};

/** A database: a cylinder banded like a stack of platters. */
export function db(
  at: P,
  o: Opt & { w?: number; h?: number; bands?: number; icon?: LucideIcon } = {},
): Part {
  const { w = 66, h = 82, bands = 2 } = o;
  const e = 9;
  const arc = (y: number) => `M0 ${r2(y)}A${w / 2} ${e} 0 0 0 ${w} ${r2(y)}`;
  const side = `M0 ${e}V${h - e}A${w / 2} ${e} 0 0 0 ${w} ${h - e}V${e}`;
  const top = <ellipse cx={w / 2} cy={e} rx={w / 2} ry={e} />;
  return piece(
    at,
    w,
    h,
    <>
      <path d={side} />
      {top}
      {range(bands).map((i) => (
        <path key={i} d={arc(e + ((i + 1) * (h - 2 * e)) / (bands + 1))} />
      ))}
    </>,
    <>
      <path d={`${side}Z`} />
      {top}
    </>,
    o,
  );
}

/** A padlock: body, shackle and keyhole. Stands in front of what it guards. */
export function padlock(at: P, s = 1, { open = false } = {}): Part {
  const w = 42;
  const h = 56;
  const hook = open
    ? "M10 26V13A11 11 0 0 1 32 13"
    : "M10 26V13A11 11 0 0 1 32 13V26";
  const scaled = (el: React.ReactNode) => <g transform={`scale(${s})`}>{el}</g>;
  const body = <rect y={24} width={w} height={h - 24} rx={7} />;
  return {
    ...piece(
      at,
      w * s,
      h * s,
      scaled(
        <>
          <path d={hook} />
          {body}
          <circle cx={w / 2} cy={37} r={3} />
          <path d={`M${w / 2} 40v6`} />
        </>,
      ),
      scaled(
        <>
          <path d={hook} fill="none" />
          {body}
        </>,
      ),
    ),
    layer: 2,
  };
}

/** A round marker, an icon inside: a status on top of a scene. `at` is its centre. */
export function badge([x, z]: P, Icon: LucideIcon): Part {
  const circle = <circle cx={16} cy={16} r={16} />;
  return front(
    piece(
      [x, z - 16 / STEP],
      32,
      32,
      <>
        {circle}
        {iconIn(Icon, { x: 0, y: 0, w: 32, h: 32 }, 0.56)}
      </>,
      circle,
    ),
  );
}

/** A member: the picture on their account. */
export function person(at: P, { ghost }: Opt = {}): Part {
  const face = <circle cx={30} cy={30} r={30} />;
  return piece(
    at,
    60,
    60,
    <>
      {face}
      <circle cx={30} cy={23} r={9} />
      <path d="M11 53C12 43 20 39 30 39S48 43 49 53" />
    </>,
    face,
    { ghost },
  );
}

/** A wire globe. */
export function globe(at: P, r = 36): Part {
  const face = <circle cx={r} cy={r} r={r} />;
  const k = r2(r * 0.87);
  return piece(
    at,
    r * 2,
    r * 2,
    <>
      {face}
      <ellipse cx={r} cy={r} rx={r2(r * 0.42)} ry={r} />
      <path
        d={`M0 ${r}H${2 * r}M${r2(r - k)} ${r / 2}H${r2(r + k)}M${r2(r - k)} ${r * 1.5}H${r2(r + k)}`}
      />
    </>,
    face,
  );
}

/** A dial or a stop on a line, centred at wire height above `at`. */
export function disc(at: P, r: number, Icon?: LucideIcon, o: Opt = {}): Part {
  const e = <circle cx={r} cy={r} r={r} />;
  return piece(
    [at[0], at[1] + (MID - r) / STEP],
    r * 2,
    r * 2,
    <>
      {e}
      {Icon && iconIn(Icon, { x: 0, y: 0, w: r * 2, h: r * 2 }, 0.56)}
    </>,
    e,
    o,
  );
}

/** A dashed frame round what stands inside it: an Environment, a place to fill. */
export const zone = (at: P, w: number, h: number): Part =>
  back(box(at, w, h, undefined, { ghost: true, q: 14 }));

/** The line things stand on. */
export const ground = ([x, z]: P, w: number): Part =>
  back(piece([x, z], w, 1, <path d={`M0 0H${w}`} />));

/** A wire between points at wire height, dashed unless `solid`, with an arrowhead when asked. */
export function link(
  points: P[],
  o: { solid?: boolean; arrow?: boolean; pulse?: boolean } = {},
): Part {
  const s = points.map((p) => {
    const [x, y] = pt(p);
    return [x, y - MID];
  });
  const [bx, by] = s[s.length - 1];
  const xs = s.map((p) => p[0]);
  const ys = s.map((p) => p[1]);
  const route = (
    <g>
      <polyline
        strokeDasharray={o.solid ? undefined : DASH}
        points={s.map((p) => p.join(",")).join(" ")}
      />
      {o.arrow && <path d={`M${bx - 7} ${by - 6}l7 6l-7 6`} />}
    </g>
  );
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return {
    layer: 0,
    box: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y },
    el: o.pulse ? <Pulse>{route}</Pulse> : route,
  };
}

function fit(boxes: Bounds[], pad = 6) {
  const x0 = Math.min(...boxes.map((b) => b.x)) - pad;
  const y0 = Math.min(...boxes.map((b) => b.y)) - pad;
  return [
    r2(x0),
    r2(y0),
    r2(Math.max(...boxes.map((b) => b.x + b.w)) + pad - x0),
    r2(Math.max(...boxes.map((b) => b.y + b.h)) + pad - y0),
  ];
}

const hash = (s: string) => {
  let h = 5381;
  for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h.toString(36);
};

/** An outline drawing from parts, ready to render; `label` is what a screen reader says. */
export function draw(label: string, parts: Part[], className?: string) {
  const [vx, vy, vw, vh] = fit(parts.map((p) => p.box));
  const id = `art-${hash(label)}`;
  const hiding = [0, 1].map((l) => parts.filter((p) => p.layer > l && p.shape));
  const edge = { x: vx - 40, y: vy - 40, width: vw + 80, height: vh + 80 };
  return (
    <svg
      viewBox={`${vx} ${vy} ${vw} ${vh}`}
      width={r2(vw * SCALE)}
      height={r2(vh * SCALE)}
      role="img"
      aria-label={label}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn(
        "art shrink-0 overflow-visible text-muted-foreground opacity-60",
        className,
      )}
    >
      {hiding.map(
        (m, l) =>
          m.length > 0 && (
            <mask
              key={l}
              id={`${id}-${l}`}
              maskUnits="userSpaceOnUse"
              {...edge}
            >
              <rect {...edge} fill="white" stroke="none" />
              <g fill="black" stroke="black" strokeWidth={5}>
                {m.map((p, i) => (
                  <React.Fragment key={i}>{p.shape}</React.Fragment>
                ))}
              </g>
            </mask>
          ),
      )}
      {[0, 1, 2].map((l) => (
        <g key={l} mask={hiding[l]?.length ? `url(#${id}-${l})` : undefined}>
          {parts
            .filter((p) => p.layer === l)
            .map((p, i) => (
              <React.Fragment key={i}>{p.el}</React.Fragment>
            ))}
        </g>
      ))}
    </svg>
  );
}

/** A drawing as a component, for a drawing that never changes; `label` is its key in `art`. */
export function art(label: keyof Messages["art"], parts: Part[]) {
  function Art({ className }: { className?: string }) {
    const t = useTranslations("art");
    return draw(t(label), parts, className);
  }
  return Art;
}
