"use client";

import { motion, type Transition } from "motion/react";

import { cn } from "@/lib/utils";

const CONFETTI = 12;
// Confetti in one colour reads as an error state, and a hex would be wrong in one of the themes.
const COLOURS = ["bg-primary", "bg-success", "bg-warning"];

type Flight = {
  style?: React.CSSProperties;
  keyframes: Record<string, (number | string)[]>;
  transition: Transition;
};

export function ConfettiBurst({
  className,
  count = CONFETTI,
  spread = 46,
  rain = false,
  cannons = false,
}: {
  className?: string;
  count?: number;
  spread?: number;
  rain?: boolean;
  cannons?: boolean;
}) {
  const windowWide = rain || cannons;
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none motion-reduce:hidden",
        windowWide
          ? "fixed inset-0 overflow-hidden"
          : "absolute top-1/2 left-1/2 size-0",
        className,
      )}
    >
      {Array.from({ length: count }, (_, i) => {
        const f = cannons
          ? cannonFlight(i)
          : rain
            ? rainFlight(i)
            : burstFlight(i, count, spread);
        return (
          <motion.span
            key={i}
            className={cn(
              "absolute block h-2.5 w-1.5 rounded-[1px]",
              COLOURS[i % 3],
            )}
            style={f.style}
            initial={Object.fromEntries(
              Object.entries(f.keyframes).map(([k, v]) => [k, v[0]]),
            )}
            animate={f.keyframes}
            transition={f.transition}
          />
        );
      })}
    </span>
  );
}

const spin = (i: number) => i * 47 + 180;

// Thrown out of the middle at an even spread of angles, then dropping a little.
function burstFlight(i: number, count: number, spread: number): Flight {
  const a = (i / count + 0.02) * 2 * Math.PI;
  const d = Math.round(spread + (i % 3) * spread * 0.35);
  const timing = {
    duration: 1.1,
    delay: i * 0.022,
    ease: [0.16, 1, 0.3, 1] as const,
  };
  return {
    keyframes: {
      opacity: [0, 1, 0],
      x: [0, Math.cos(a) * d],
      y: [0, Math.sin(a) * d + 26],
      scale: [0.4, 1],
      rotate: [0, spin(i)],
    },
    transition: { ...timing, opacity: { ...timing, times: [0, 0.12, 1] } },
  };
}

// Falls across the whole window with a little drift; nearly linear, since confetti does not ease out.
function rainFlight(i: number): Flight {
  const timing = {
    duration: 2.2 + (i % 4) * 0.45,
    delay: i * 0.04,
    ease: [0.35, 0.15, 0.6, 1] as const,
  };
  return {
    style: { left: `${(i * 37) % 100}%`, top: 0 },
    keyframes: {
      opacity: [0, 1, 1, 0],
      x: [0, ((i % 5) - 2) * 26],
      y: ["-12vh", "104vh"],
      rotate: [0, spin(i)],
    },
    transition: {
      ...timing,
      opacity: { ...timing, times: [0, 0.08, 0.85, 1] },
    },
  };
}

// Out of the barrel it decelerates, past the apex it accelerates: one curve would read as a balloon.
const BARREL = [0.12, 0.6, 0.35, 1] as const;
const DROP = [0.5, 0, 0.9, 0.6] as const;

function cannonFlight(i: number): Flight {
  const fromRight = i % 2 === 1;
  const vx = (fromRight ? -1 : 1) * (26 + ((i * 13) % 58));
  const vy = 34 + ((i * 17) % 40);
  const timing = { duration: 1.9 + (i % 5) * 0.28, delay: i * 0.016 };
  return {
    style: { left: fromRight ? "100%" : "0%", bottom: 0 },
    keyframes: {
      opacity: [0, 1, 1, 0],
      x: ["0vw", `${vx * 0.6}vw`, `${vx}vw`],
      y: ["0vh", `${-vy}vh`, "22vh"],
      rotate: [0, spin(i) * 0.45, spin(i)],
    },
    transition: {
      ...timing,
      times: [0, 0.45, 1],
      ease: [BARREL, DROP],
      opacity: {
        ...timing,
        times: [0, 0.08, 0.45, 1],
        ease: [BARREL, BARREL, DROP],
      },
    },
  };
}
