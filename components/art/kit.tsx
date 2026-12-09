/* eslint-disable react/display-name -- a painter returns SVG for a face, it is not a component */
import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Pulse } from "@/components/motion/pulse";
import type { Messages } from "@/lib/i18n/catalog";
import { cn } from "@/lib/utils";

/** A point in grid steps: x runs down-right, y down-left, z up. */
export type P = [number, number, number];
type Bounds = { at: P; size: P };

/** One piece of a drawing. A higher layer hides the lines of the lower ones behind its `shape`. */
export type Part = {
  el: React.ReactNode;
  box: Bounds;
  shape?: React.ReactNode;
  layer: 0 | 1 | 2;
};

const RUN = 48;
const UNIT = 32 * Math.sqrt(3);
const COS = RUN / UNIT;
const RX = RUN * Math.SQRT2;
const RY = UNIT / Math.SQRT2;
const SCALE = 0.5;
const DASH = "3 4";

/** A point `s` half-steps right of the origin on screen, `f` steps toward the viewer, `z` up. */
export const X = (s: number, z = 0, f = 0): P => [s / 2 + f, -s / 2 + f, z];

const r2 = (n: number) => Math.round(n * 100) / 100;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const pt = ([x, y, z]: P): [number, number] => [
  r2((x - y) * RUN),
  r2(((x + y) / 2 - z) * UNIT),
];
const poly = (ps: P[]) => ps.map((p) => pt(p).join(",")).join(" ");

function hull([x, y, z]: P, [w, d, h]: P): P[] {
  if (h === 0)
    return [
      [x, y, z],
      [x + w, y, z],
      [x + w, y + d, z],
      [x, y + d, z],
    ];
  return [
    [x, y, z + h],
    [x + w, y, z + h],
    [x + w, y, z],
    [x + w, y + d, z],
    [x, y + d, z],
    [x, y + d, z + h],
  ];
}

const PLANE = {
  left: [COS, 0.5, 0, 1],
  right: [COS, -0.5, 0, 1],
  top: [COS, 0.5, -COS, 0.5],
} as const;
export type Face = keyof typeof PLANE;

/** A flat drawing laid on a plane; one local px is one px of edge, top-left at `at`. */
function Decal({
  face,
  at,
  children,
}: {
  face: Face;
  at: P;
  children: React.ReactNode;
}) {
  const [a, b, c, d] = PLANE[face];
  const [e, f] = pt(at);
  return <g transform={`matrix(${a} ${b} ${c} ${d} ${e} ${f})`}>{children}</g>;
}

function frame([x, y, z]: P, [w, d, h]: P, face: Face) {
  if (face === "left")
    return { o: [x, y + d, z + h] as P, w: w * UNIT, h: h * UNIT };
  if (face === "right")
    return { o: [x + w, y + d, z + h] as P, w: d * UNIT, h: h * UNIT };
  return { o: [x, y, z + h] as P, w: w * UNIT, h: d * UNIT };
}

/** What a face shows: an icon, or a drawing in its own w by h px. */
export type Paint = LucideIcon | ((w: number, h: number) => React.ReactNode);
export type Faces = Partial<Record<Face, Paint>>;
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
      strokeWidth={1.5}
      overflow="visible"
    />
  );
}

const paintFace = (p: Paint, w: number, h: number) =>
  typeof p === "function"
    ? (p as (w: number, h: number) => React.ReactNode)(w, h)
    : iconIn(p, { x: 0, y: 0, w, h });

function paint(at: P, size: P, faces: Faces) {
  return (Object.keys(faces) as Face[]).map((f) => {
    const { o, w, h } = frame(at, size, f);
    return (
      <Decal key={f} face={f} at={o}>
        {paintFace(faces[f]!, w, h)}
      </Decal>
    );
  });
}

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
              <circle key={j} cx={r2(vx + j * 5)} cy={y} r={1.2} />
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
      <path d={`M0 ${r2(h * 0.22)}H${r2(w)}`} />
      {range(3).map((i) => (
        <circle key={i} cx={r2(6 + i * 5)} cy={r2(h * 0.11)} r={1.4} />
      ))}
      {body?.({ x: w * 0.12, y: h * 0.3, w: w * 0.76, h: h * 0.6 })}
    </>
  );

/** A face with a margin round `body`. */
export const bare =
  (body: Body): Paint =>
  (w, h) =>
    body({ x: w * 0.14, y: h * 0.14, w: w * 0.72, h: h * 0.72 });

/** The front of a disk: a slot and two lights. */
export const drive: Paint = (w, h) => (
  <>
    <path d={`M${r2(w * 0.1)} ${r2(h / 2)}H${r2(w * 0.45)}`} />
    <circle cx={r2(w * 0.74)} cy={r2(h / 2)} r={1.8} />
    <circle cx={r2(w * 0.86)} cy={r2(h / 2)} r={1.8} />
  </>
);

type Opt = { ghost?: boolean };

/** A cuboid: only the edges you can see, dashed when it is not there yet. */
export function block(
  at: P,
  size: P,
  faces: Faces = {},
  { ghost }: Opt = {},
): Part {
  const [x, y, z] = at;
  const [w, d, h] = size;
  const f: P = [x + w, y + d, z + h];
  const inner =
    h > 0
      ? `M${pt([x, y + d, z + h])}L${pt(f)}L${pt([x + w, y, z + h])}M${pt(f)}L${pt([x + w, y + d, z])}`
      : "";
  return {
    layer: 1,
    box: { at, size },
    shape: ghost ? undefined : <polygon points={poly(hull(at, size))} />,
    el: (
      <g strokeDasharray={ghost ? DASH : undefined}>
        <polygon points={poly(hull(at, size))} />
        {inner && <path d={inner} />}
        {paint(at, size, faces)}
      </g>
    ),
  };
}

/** Moves a part to the front, so it hides what stands behind it. */
export const front = (p: Part): Part => ({ ...p, layer: 2 });

/** A deployed App: a box with a browser window on its front. */
export const app = (at: P, o: Opt & { body?: Body; right?: Paint } = {}) =>
  block(
    at,
    [1.2, 1.1, 0.85],
    { left: win(o.body ?? rows(2)), ...(o.right && { right: o.right }) },
    o,
  );

/** A crate with a lid line, an icon on its front. */
export function crate(at: P, o: Opt & { icon?: LucideIcon; size?: P } = {}) {
  const lid = (w: number, h: number) => (
    <path d={`M0 ${r2(h * 0.24)}H${r2(w)}`} />
  );
  return block(
    at,
    o.size ?? [1, 0.8, 0.62],
    {
      left: (w, h) => (
        <>
          {lid(w, h)}
          {o.icon && iconIn(o.icon, { x: 0, y: h * 0.24, w, h: h * 0.76 }, 0.6)}
        </>
      ),
      right: lid,
    },
    o,
  );
}

/** A server: stacked units, each with a slot and a light. */
export function server(at: P, o: Opt & { units?: number; right?: Paint } = {}) {
  const units = o.units ?? 3;
  const u = 0.42 * UNIT;
  return block(
    at,
    [1.2, 1, units * 0.42],
    {
      left: (w: number) =>
        range(units).map((i) => (
          <g key={i}>
            {i > 0 && <path d={`M0 ${r2(i * u)}H${r2(w)}`} />}
            <path d={`M${r2(w * 0.12)} ${r2(i * u + u / 2)}H${r2(w * 0.5)}`} />
            <circle cx={r2(w * 0.84)} cy={r2(i * u + u / 2)} r={1.8} />
          </g>
        )),
      right:
        o.right ??
        ((w: number) =>
          range(units - 1).map((i) => (
            <path key={i} d={`M0 ${r2((i + 1) * u)}H${r2(w)}`} />
          ))),
    },
    o,
  );
}

/** An upright panel: a screen, a card, a sheet. Faces left unless `facing` says right. */
export function panel(
  at: P,
  face: Paint,
  o: Opt & { w?: number; h?: number; facing?: "left" | "right" } = {},
) {
  const { w = 1.5, h = 1.05, facing = "left" } = o;
  return facing === "left"
    ? block(at, [w, 0.08, h], { left: face }, o)
    : block(at, [0.08, w, h], { right: face }, o);
}

/** A placard standing on its edge, an icon on it. */
export const sign = (
  at: P,
  Icon: LucideIcon,
  o: Opt & { s?: number; facing?: "left" | "right" } = {},
) => panel(at, bare(icon(Icon, 0.9)), { ...o, w: o.s ?? 0.9, h: o.s ?? 0.9 });

/** A phone standing up, `body` on its screen. */
export const phone = (
  at: P,
  body: Body,
  o: Opt & { facing?: "left" | "right" } = {},
) =>
  panel(
    at,
    (w, h) => (
      <>
        <path
          d={`M${r2(w * 0.4)} ${r2(h * 0.07)}h${r2(w * 0.2)}M${r2(w * 0.35)} ${r2(h * 0.93)}h${r2(w * 0.3)}`}
        />
        {body({ x: w * 0.15, y: h * 0.16, w: w * 0.7, h: h * 0.68 })}
      </>
    ),
    { ...o, w: 0.62, h: 1.1 },
  );

/** A sheet lying flat, `body` printed on it. */
export const sheet = (
  at: P,
  body: Body,
  o: Opt & { w?: number; d?: number } = {},
) => block(at, [o.w ?? 1.2, o.d ?? 0.9, 0], { top: bare(body) }, o);

/** A database: a cylinder banded like a stack of platters, standing on `at`. */
export function db(
  at: P,
  o: Opt & { r?: number; h?: number; bands?: number; top?: LucideIcon } = {},
): Part {
  const { r = 0.5, h = 1.05, bands = 2 } = o;
  const [cx, cy] = pt(at);
  const rx = r2(RX * r);
  const ry = r2(RY * r);
  const top = r2(cy - h * UNIT);
  const arc = (y: number) =>
    `M${cx - rx} ${r2(y)}A${rx} ${ry} 0 0 0 ${cx + rx} ${r2(y)}`;
  const side = `M${cx - rx} ${top}V${cy}A${rx} ${ry} 0 0 0 ${cx + rx} ${cy}V${top}`;
  return {
    layer: 1,
    box: { at: [at[0] - r, at[1] - r, at[2]], size: [2 * r, 2 * r, h] },
    shape: o.ghost ? undefined : (
      <>
        <path d={`${side}Z`} />
        <ellipse cx={cx} cy={top} rx={rx} ry={ry} />
      </>
    ),
    el: (
      <g strokeDasharray={o.ghost ? DASH : undefined}>
        <path d={side} />
        <ellipse cx={cx} cy={top} rx={rx} ry={ry} />
        {range(bands).map((i) => (
          <path key={i} d={arc(top + ((i + 1) * (cy - top)) / (bands + 1))} />
        ))}
        {o.top && (
          <Decal face="top" at={[at[0] - r * 0.6, at[1] - r * 0.6, at[2] + h]}>
            {iconIn(
              o.top,
              { x: 0, y: 0, w: r * 1.2 * UNIT, h: r * 1.2 * UNIT },
              0.8,
            )}
          </Decal>
        )}
      </g>
    ),
  };
}

/** A padlock: body, shackle and keyhole. Stands in front of what it guards. */
export function padlock(at: P, s = 0.8, { open = false } = {}): Part {
  const [x, y, z] = at;
  const size: P = [0.7 * s, 0.36 * s, 0.56 * s];
  const body = block(at, size, {
    left: (w, h) => <path d={`M${r2(w / 2)} ${r2(h * 0.36)}v${r2(h * 0.3)}`} />,
  });
  const W = size[0] * UNIT;
  const H = 0.46 * s * UNIT;
  const rad = W * 0.28;
  const top = open ? rad - H * 0.35 : rad;
  const shackle = (
    <Decal face="left" at={[x, y + size[1] / 2, z + size[2] + 0.46 * s]}>
      <path
        d={`M${r2(W * 0.22)} ${r2(H)}V${r2(top)}A${r2(rad)} ${r2(rad)} 0 0 1 ${r2(W * 0.78)} ${r2(top)}V${r2(open ? top + H * 0.4 : H)}`}
      />
    </Decal>
  );
  return {
    layer: 2,
    box: { at, size: [size[0], size[1], size[2] + 0.5 * s] },
    shape: (
      <>
        {body.shape}
        {shackle}
      </>
    ),
    el: (
      <>
        {body.el}
        {shackle}
      </>
    ),
  };
}

/** A round marker floating in front, an icon inside: a status on top of a scene. */
export function badge(at: P, Icon: LucideIcon): Part {
  const [cx, cy] = pt(at);
  const circle = <circle cx={cx} cy={cy} r={13} />;
  return {
    layer: 2,
    box: {
      at: [at[0] - 0.2, at[1] - 0.2, at[2] - 0.25],
      size: [0.4, 0.4, 0.5],
    },
    shape: circle,
    el: (
      <>
        {circle}
        <Icon
          x={cx - 7.5}
          y={cy - 7.5}
          width={15}
          height={15}
          strokeWidth={1.5}
        />
      </>
    ),
  };
}

/** A person: a head over a rounded body. */
export function person(at: P, { ghost }: Opt = {}): Part {
  const body = db(at, { r: 0.3, h: 0.45, bands: 0, ghost });
  const [hx, hy] = pt([at[0], at[1], at[2] + 0.9]);
  return {
    ...body,
    box: { at: [at[0] - 0.3, at[1] - 0.3, at[2]], size: [0.6, 0.6, 1.15] },
    shape: ghost ? undefined : (
      <>
        {body.shape}
        <circle cx={hx} cy={hy} r={11} />
      </>
    ),
    el: (
      <>
        {body.el}
        <circle
          cx={hx}
          cy={hy}
          r={11}
          strokeDasharray={ghost ? DASH : undefined}
        />
      </>
    ),
  };
}

/** A wire globe resting on `at`. */
export function globe(at: P, r = 0.55): Part {
  const [cx, cy] = pt([at[0], at[1], at[2] + r * 1.2]);
  const R = r2(RX * r);
  return {
    layer: 1,
    box: { at: [at[0] - r, at[1] - r, at[2]], size: [2 * r, 2 * r, 2.4 * r] },
    shape: <circle cx={cx} cy={cy} r={R} />,
    el: (
      <>
        <circle cx={cx} cy={cy} r={R} />
        <ellipse cx={cx} cy={cy} rx={R} ry={r2(R * 0.36)} />
        <ellipse cx={cx} cy={cy} rx={r2(R * 0.42)} ry={R} />
      </>
    ),
  };
}

/** A round plate lying flat, an icon on it: a dial, a clock face. */
export function disc(at: P, r: number, Icon?: LucideIcon, o: Opt = {}): Part {
  const [cx, cy] = pt(at);
  const e = <ellipse cx={cx} cy={cy} rx={r2(RX * r)} ry={r2(RY * r)} />;
  return {
    layer: 1,
    box: { at: [at[0] - r, at[1] - r, at[2]], size: [2 * r, 2 * r, 0] },
    shape: o.ghost ? undefined : e,
    el: (
      <g strokeDasharray={o.ghost ? DASH : undefined}>
        {e}
        {Icon && (
          <Decal face="top" at={[at[0] - r * 0.7, at[1] - r * 0.7, at[2]]}>
            {iconIn(
              Icon,
              { x: 0, y: 0, w: r * 1.4 * UNIT, h: r * 1.4 * UNIT },
              0.9,
            )}
          </Decal>
        )}
      </g>
    ),
  };
}

/** A dashed plate on the ground: where things stand. */
export const floor = (at: P, w: number, d: number): Part => ({
  layer: 0,
  box: { at, size: [w, d, 0] },
  el: <polygon strokeDasharray="2 5" points={poly(hull(at, [w, d, 0]))} />,
});

/** A route between grid points, dashed unless `solid`, with an arrowhead when asked. */
export function link(
  points: P[],
  o: { solid?: boolean; arrow?: boolean; pulse?: boolean } = {},
): Part {
  const s = points.map(pt);
  const [ax, ay] = s[s.length - 2];
  const [bx, by] = s[s.length - 1];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const [ux, uy] = [(ax - bx) / len, (ay - by) / len];
  const wing = (a: number) =>
    `${r2(bx + 7 * (ux * Math.cos(a) - uy * Math.sin(a)))},${r2(by + 7 * (ux * Math.sin(a) + uy * Math.cos(a)))}`;
  const lo = [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i])));
  const route = (
    <g>
      <polyline
        strokeDasharray={o.solid ? undefined : DASH}
        points={s.map((p) => p.join(",")).join(" ")}
      />
      {o.arrow && (
        <polyline points={`${wing(0.5)} ${bx},${by} ${wing(-0.5)}`} />
      )}
    </g>
  );
  return {
    layer: 0,
    box: { at: lo as P, size: hi.map((v, i) => v - lo[i]) as P },
    el: o.pulse ? <Pulse>{route}</Pulse> : route,
  };
}

function fit(boxes: Bounds[], pad = 8) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const { at, size } of boxes)
    for (const dx of [0, size[0]])
      for (const dy of [0, size[1]])
        for (const dz of [0, size[2]]) {
          const [sx, sy] = pt([at[0] + dx, at[1] + dy, at[2] + dz]);
          xs.push(sx);
          ys.push(sy);
        }
  const x0 = Math.min(...xs) - pad;
  const y0 = Math.min(...ys) - pad;
  return [
    r2(x0),
    r2(y0),
    r2(Math.max(...xs) + pad - x0),
    r2(Math.max(...ys) + pad - y0),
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
