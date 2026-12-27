"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ArrowUp, X } from "lucide-react";

import {
  BAD,
  Badge,
  DOTTED,
  Dot,
  FlatArt,
  INFO,
  INK,
  LIVE,
  Line,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { enter, glide, loop, type Move } from "@/components/art/moves";
import { MARK_PATH } from "@/components/logo";
import { GLOBE_DONE, GLOBE_REST, type GlobeState } from "./deplo-updates-state";
import { GLOBE, GRID, LAND, PINS, ROUTES } from "./update-globe";

// One light down a route, in seconds: a step is left only between two of them.
const PASS = 1.2;

/** The update's way around the world: a light runs down the step under way, and what is done stays green. */
export function UpdateGraphic({
  at,
  failed = false,
  className,
}: GlobeState & { className?: string }) {
  const t = useTranslations("platform.updates");
  const shown = usePaced(at, failed);
  const { x, y, r } = GLOBE;
  const done = shown === GLOBE_DONE;
  const running = shown > GLOBE_REST.at && !done && !failed;
  return (
    <FlatArt
      label={t("art", { product: "Deplo" })}
      view="0 12 432 372"
      className={className}
    >
      <circle cx={x} cy={y} r={r} fill={INK.page} stroke={INK.line} />
      <path d={GRID} stroke={INK.faint} strokeWidth={1} />
      <g data-scale="" stroke={INK.line}>
        {LAND.map(({ width, d }) => (
          <path key={width} d={d} strokeWidth={width} />
        ))}
      </g>

      {ROUTES.map((d, i) => (
        <React.Fragment key={d}>
          <Line d={d} ink={INK.text} dash={DOTTED} />
          <Fade on={running && i === shown}>
            <Line d={d} ink={`color-mix(in srgb, ${INFO} 38%, ${INK.page})`} />
          </Fade>
          <Fade on={i < shown}>
            <Line d={d} ink={LIVE} />
          </Fade>
        </React.Fragment>
      ))}
      {running && <Light key={shown} d={ROUTES[shown]} ink={INFO} />}
      {done && <Light d={LAP} ink={LIVE} once />}

      {PINS.map(([px, py], i) => (
        <React.Fragment key={px}>
          <circle cx={px} cy={py} r={9} fill={INK.page} stroke={INK.line} />
          <Dot x={px} y={py} r={3} />
          <Fade on={running && i === shown}>
            <Badge x={px} y={py} r={14} ink={INFO} icon={ArrowUp} />
          </Fade>
          <Fade on={failed && i === shown}>
            <Badge x={px} y={py} r={14} ink={BAD} icon={X} />
          </Fade>
          <Fade on={i < shown}>
            <Badge x={px} y={py} r={11} />
          </Fade>
        </React.Fragment>
      ))}

      <g transform={`translate(${x - 29} ${y - 30}) scale(2.32)`} data-scale="">
        <path
          d={MARK_PATH}
          fill={INK.page}
          stroke={INK.page}
          strokeWidth={14}
        />
        <Moving
          key={String(done)}
          move={
            done
              ? enter({ opacity: 0.38 }, 0.8, 1.5)
              : glide({ opacity: 0.38 }, 0, "linear")
          }
        >
          <path d={MARK_PATH} fill={INK.strong} />
        </Moving>
      </g>
    </FlatArt>
  );
}

/** Follows `at` one step per light, so a quick step is still seen and none is cut halfway. */
function usePaced(at: number, failed: boolean): number {
  const [shown, setShown] = React.useState(at);
  if (shown !== at && (failed || shown === GLOBE_REST.at || at < shown))
    setShown(at);
  const target = React.useRef(at);
  React.useEffect(() => {
    target.current = at;
  }, [at]);
  const running = shown > GLOBE_REST.at && shown < GLOBE_DONE && !failed;
  React.useEffect(() => {
    if (!running) return;
    const beat = setInterval(
      () => setShown((s) => Math.min(s + 1, Math.max(s, target.current))),
      PASS * 1000,
    );
    return () => clearInterval(beat);
  }, [running]);
  return shown;
}

function Fade({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <Moving move={glide({ opacity: on ? 1 : 0 }, 0.35, "easeInOut")}>
      {children}
    </Moving>
  );
}

const LAP = ROUTES.map((d, i) => (i ? d.replace("M", "L") : d)).join("");

const lengthOf = (d: string) => {
  const at = d
    .split(/[ML]/)
    .slice(1)
    .map((p) => p.split(" ").map(Number));
  return at
    .slice(1)
    .reduce(
      (sum, [x, y], i) => sum + Math.hypot(x - at[i][0], y - at[i][1]),
      0,
    );
};

const HALO = [9, 6.5, 4.5];
const CORE = 12;

// Dashes that all end at the head, each longer than the last: the overlap is what fades the tail.
function Light({ d, ink, once }: { d: string; ink: string; once?: boolean }) {
  const tail = once ? 150 : 58;
  const length = lengthOf(d);
  const dash = (n: number) => `0 ${tail - n} ${n} ${length + tail}`;
  const run = { strokeDashoffset: [tail, -length] };
  const off = { strokeDashoffset: tail };
  const move: Move = once
    ? {
        name: "light",
        animate: run,
        transition: { duration: 1.9, delay: 0.3, ease: "linear" },
        still: off,
      }
    : loop("light", run, { duration: PASS, ease: "linear" }, off);
  return (
    <Moving move={move}>
      <g data-scale="" strokeLinecap="butt">
        {HALO.map((width) => (
          <path
            key={width}
            d={d}
            stroke={ink}
            strokeWidth={width}
            strokeOpacity={0.14}
            strokeDasharray={dash(tail * 0.4)}
          />
        ))}
        {Array.from({ length: CORE }, (_, i) => (
          <path
            key={i}
            d={d}
            stroke={`color-mix(in srgb, ${ink} ${100 - 65 * (i / CORE) ** 2}%, ${INK.strong})`}
            strokeWidth={1.5 + (0.7 * i) / CORE}
            strokeOpacity={0.2}
            strokeDasharray={dash(tail * (1 - i / CORE))}
          />
        ))}
      </g>
    </Moving>
  );
}
