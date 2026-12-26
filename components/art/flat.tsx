import type * as React from "react";
import { Check, type LucideIcon } from "lucide-react";

import { Moving } from "@/components/art/move";
import { blink } from "@/components/art/moves";
import { MARK_PATH, MARK_VIEWBOX } from "@/components/logo";
import type { AgentDef } from "@/components/settings/mcp/agents";
import { cn } from "@/lib/utils";

/** The greys of a drawing, quieter than the page's own: `.flat-art` in globals.css sets them. */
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

const HAIR = 1.25;

/** A flat drawing; `view` is its viewBox and `label` what a screen reader says;
 * without one the drawing is decorative. */
export function FlatArt({
  label,
  view,
  className,
  children,
}: {
  label?: string;
  view: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <svg
      viewBox={view}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
      fill="none"
      stroke="none"
      strokeWidth={HAIR}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("flat-art shrink-0 overflow-visible", className)}
    >
      {children}
    </svg>
  );
}

export function Line({
  d,
  ink = INK.line,
  dash,
  width,
}: {
  d: string;
  ink?: string;
  dash?: string;
  width?: number;
}) {
  return <path d={d} stroke={ink} strokeWidth={width} strokeDasharray={dash} />;
}

/** Round dots along a line, for a link that is not there yet. */
export const DOTTED = "0.1 6";

export function Plate({
  x,
  y,
  w,
  h,
  q = 6,
  ink = INK.line,
  fill = INK.fill,
  dash,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  q?: number;
  ink?: string;
  fill?: string;
  dash?: string;
}) {
  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={q}
      fill={fill}
      stroke={ink}
      strokeDasharray={dash}
    />
  );
}

/** A line of text, drawn as a bar: a drawing never carries words. */
export function Words({
  x,
  y,
  w,
  h = 2,
  ink = INK.line,
}: {
  x: number;
  y: number;
  w: number;
  h?: number;
  ink?: string;
}) {
  return (
    <rect x={x} y={y - h / 2} width={w} height={h} rx={h / 2} fill={ink} />
  );
}

export function Dot({
  x,
  y,
  r = 2.5,
  ink = INK.text,
}: {
  x: number;
  y: number;
  r?: number;
  ink?: string;
}) {
  return <circle cx={x} cy={y} r={r} fill={ink} />;
}

export function Glyph({
  icon: Icon,
  x,
  y,
  size,
  ink = INK.text,
  width = 1.25,
}: {
  icon: LucideIcon;
  x: number;
  y: number;
  size: number;
  ink?: string;
  width?: number;
}) {
  return (
    <Icon
      x={x - size / 2}
      y={y - size / 2}
      width={size}
      height={size}
      color={ink}
      strokeWidth={width}
    />
  );
}

/** A square tile, an icon in its middle; `x`, `y` is the centre. */
export function Tile({
  x,
  y,
  size,
  icon,
  ink = INK.line,
  iconInk,
  fill = INK.fill,
  dash,
}: {
  x: number;
  y: number;
  size: number;
  icon?: LucideIcon;
  ink?: string;
  iconInk?: string;
  fill?: string;
  dash?: string;
}) {
  return (
    <>
      <Plate
        x={x - size / 2}
        y={y - size / 2}
        w={size}
        h={size}
        q={size * 0.22}
        ink={ink}
        fill={fill}
        dash={dash}
      />
      {icon && (
        <Glyph icon={icon} x={x} y={y} size={size * 0.46} ink={iconInk} />
      )}
    </>
  );
}

/** Deplo's mark on its own, `x`, `y` its centre. */
export function Mark({
  x,
  y,
  size,
  ink = INK.strong,
}: {
  x: number;
  y: number;
  size: number;
  ink?: string;
}) {
  return (
    <svg
      x={x - size / 2}
      y={y - size / 2}
      width={size}
      height={size}
      viewBox={MARK_VIEWBOX}
    >
      <path d={MARK_PATH} fill={ink} />
    </svg>
  );
}

export function DeploTile({
  x,
  y,
  size,
}: {
  x: number;
  y: number;
  size: number;
}) {
  return (
    <>
      <Tile x={x} y={y} size={size} ink={INK.text} />
      <Mark x={x} y={y} size={size * 0.55} />
    </>
  );
}

const NO_BRAND = { bg: "#000", fg: "#fff" };
const DARK = /^#(0{3}$|[01][0-9a-f][01][0-9a-f][01][0-9a-f]$)/i;

/** An AI agent's own tile. A near-black brand would vanish on a dark page, so it takes the page's grey. */
export function AgentTile({
  agent,
  x,
  y,
  size,
}: {
  agent: AgentDef;
  x: number;
  y: number;
  size: number;
}) {
  const brand = agent.brand ?? NO_BRAND;
  const dark = DARK.test(brand.bg);
  const Icon = agent.icon;
  const icon = size * 0.58;
  return (
    <>
      <Plate
        x={x - size / 2}
        y={y - size / 2}
        w={size}
        h={size}
        q={size * 0.2}
        fill={dark ? INK.fill : brand.bg}
        ink={dark ? INK.line : brand.bg}
      />
      <svg
        x={x - icon / 2}
        y={y - icon / 2}
        width={icon}
        height={icon}
        viewBox="0 0 24 24"
        style={{ color: dark ? INK.strong : brand.fg }}
      >
        <Icon />
      </svg>
    </>
  );
}

/** A server: a case with its bays, standing on `y`. */
export function Rack({
  x,
  y = 138,
  w = 50,
  units = 4,
  ink = INK.line,
  led = INK.text,
  lit = units,
  dash,
}: {
  x: number;
  y?: number;
  w?: number;
  units?: number;
  ink?: string;
  led?: string;
  lit?: number;
  dash?: string;
}) {
  const h = units * 17 + 9;
  const top = y - h;
  return (
    <>
      <Plate x={x} y={top} w={w} h={h} q={5} ink={ink} dash={dash} />
      {Array.from({ length: units }, (_, i) => {
        const light = (
          <Dot
            x={x + 14}
            y={top + 12.5 + i * 17}
            r={1.9}
            ink={i < lit ? led : INK.faint}
          />
        );
        return (
          <g key={i}>
            <Plate
              x={x + 7}
              y={top + 7 + i * 17}
              w={w - 14}
              h={11}
              q={2.5}
              ink={ink}
              fill={INK.page}
              dash={dash}
            />
            {i < lit && led !== INK.text ? (
              <Moving move={blink(i)}>{light}</Moving>
            ) : (
              light
            )}
            <Words
              x={x + 20}
              y={top + 12.5 + i * 17}
              w={w - 33}
              h={1.5}
              ink={INK.faint}
            />
          </g>
        );
      })}
    </>
  );
}

/** A browser window, its bar 14 px tall. */
export function Window({
  x,
  y,
  w,
  h,
  ink = INK.line,
  dash,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  ink?: string;
  dash?: string;
}) {
  return (
    <>
      <Plate x={x} y={y} w={w} h={h} q={7} ink={ink} dash={dash} />
      <Line d={`M${x} ${y + 14}h${w}`} ink={ink} />
      {[0, 1, 2].map((i) => (
        <Dot key={i} x={x + 9 + i * 7} y={y + 7.2} r={1.8} ink={INK.line} />
      ))}
    </>
  );
}

/** A database standing on `y`, `x` its middle. */
export function Cylinder({
  x,
  y,
  w = 22,
  h = 28,
  ink = INK.text,
}: {
  x: number;
  y: number;
  w?: number;
  h?: number;
  ink?: string;
}) {
  const e = 4.5;
  const l = x - w / 2;
  const t = y - h;
  const band = (at: number) => `M${l} ${at}A${w / 2} ${e} 0 0 0 ${l + w} ${at}`;
  return (
    <g stroke={ink} fill={INK.fill}>
      <path
        d={`M${l} ${t + e}V${y - e}A${w / 2} ${e} 0 0 0 ${l + w} ${y - e}V${t + e}`}
      />
      <ellipse cx={x} cy={t + e} rx={w / 2} ry={e} />
      <path d={band(t + h / 2 + 1)} fill="none" />
    </g>
  );
}

/** A thick outlined stroke: a chain link, a digit. */
export function Tube({ d }: { d: string }) {
  return (
    <g data-scale="">
      <path d={d} stroke={INK.text} strokeWidth={9} />
      <path d={d} stroke={INK.fill} strokeWidth={7.2} />
    </g>
  );
}

/** A closed padlock, cut out of what is behind it. */
export function Padlock({
  x,
  y,
  scale = 1,
  ink = LIVE,
}: {
  x: number;
  y: number;
  scale?: number;
  ink?: string;
}) {
  const hook = "M-7 -6V-14A7 7 0 0 1 7 -14V-6";
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} data-scale="">
      <path d={hook} stroke={INK.page} strokeWidth={6.5} />
      <path d={hook} stroke={ink} strokeWidth={2.25} />
      <rect
        x={-13}
        y={-9}
        width={26}
        height={21}
        rx={4}
        fill={ink}
        stroke={INK.page}
        strokeWidth={4}
        paintOrder="stroke"
      />
      <circle cy={-0.5} r={2.6} fill={INK.page} />
      <rect x={-1.3} width={2.6} height={6} rx={1.3} fill={INK.page} />
    </g>
  );
}

/** A filled round marker, cut out of what is behind it. */
export function Badge({
  x,
  y,
  r = 10,
  ink = LIVE,
  icon = Check,
}: {
  x: number;
  y: number;
  r?: number;
  ink?: string;
  icon?: LucideIcon;
}) {
  return (
    <g data-scale="">
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={ink}
        stroke={INK.page}
        strokeWidth={r * 0.4}
        paintOrder="stroke"
      />
      <Glyph icon={icon} x={x} y={y} size={r * 1.15} ink={INK.page} width={3} />
    </g>
  );
}

/** A plug at the end of its cable, prongs toward `dir`; `x` is where the cable meets it. */
export function Plug({
  x,
  y,
  dir,
  prongs = false,
  scale = 1,
  ink = INK.line,
  fill = INK.fill,
}: {
  x: number;
  y: number;
  dir: 1 | -1;
  prongs?: boolean;
  scale?: number;
  ink?: string;
  fill?: string;
}) {
  return (
    <g
      transform={`translate(${x} ${y}) scale(${dir * scale} ${scale})`}
      stroke={ink}
    >
      <path d="M0 -9h6a7 7 0 0 1 7 7v4a7 7 0 0 1 -7 7h-6z" fill={fill} />
      {prongs && <path d="M13 -4h6M13 4h6" />}
    </g>
  );
}
