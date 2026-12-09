"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";

import type { Move } from "@/components/iso/moves";

const Kept = React.createContext(false);
let origin: number | null = null;
let kept = 0;
const since = () => (origin === null ? 0 : (performance.now() - origin) / 1000);

/** Runs the art's loops on one clock, so the loading skeleton handing over
 *  to the page continues them instead of replaying the intro. */
export function KeepTime({ children }: { children: React.ReactNode }) {
  React.useLayoutEffect(() => {
    kept++;
    origin ??= performance.now();
    return () => {
      kept--;
      queueMicrotask(() => {
        if (kept === 0) origin = null;
      });
    };
  }, []);
  return <Kept value>{children}</Kept>;
}

const first = (frames: Move["animate"]) =>
  Object.fromEntries(
    Object.entries(frames).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );

/** Plays `move` on its children, or rests on the move's still frame when motion is reduced. */
export function Iso({
  move: { name, initial, animate, transition, still },
  children,
}: {
  move: Move;
  children: React.ReactNode;
}) {
  const reduce = useReducedMotion();
  const keep = React.useContext(Kept);
  const [elapsed] = React.useState(() => (keep ? since() : 0));
  const delay = Number(transition.delay ?? 0);
  return (
    <motion.g
      data-iso={name}
      data-iso-delay={delay || undefined}
      // One first frame on the server and the client, reduced or not.
      initial={initial ?? first(animate)}
      animate={reduce ? still : animate}
      transition={
        reduce ? { duration: 0 } : { ...transition, delay: delay - elapsed }
      }
    >
      {children}
    </motion.g>
  );
}
