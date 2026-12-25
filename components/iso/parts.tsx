import type * as React from "react";
import { MARK_PATH } from "@/components/logo";
import { Box, Decal, UNIT, type P, type Tone } from "./iso";

/** Deplo's own block: white in both themes, as on deplo.build. */
export const DEPLO: Tone = {
  top: "#ffffff",
  left: "#e4e4e4",
  right: "#c9c9c9",
  stroke: "#8a8a8a",
};

// The mark's drawn width and height per step of `size`: its path is 24.58 x 25.12 in a 26 box.
const MARK_W = 24.583 / 26;
const MARK_H = 25.116 / 26;

/** The `at` that centres a `size` mark on the left-face point `centre`. */
export function markAt([x, y, z]: P, size: number): P {
  return [x - (MARK_W * size) / 2, y, z + (MARK_H * size) / 2];
}

/** The Deplo mark printed on a left face, `size` steps tall from its top-left corner `at`. */
export function Mark({
  at,
  size,
  fill = "#000",
  className,
}: {
  at: P;
  size: number;
  fill?: string;
  className?: string;
}) {
  return (
    <Decal face="left" at={at} className={className}>
      <path
        d={MARK_PATH}
        fill={fill}
        stroke="none"
        transform={`scale(${(size * UNIT) / 26})`}
      />
    </Decal>
  );
}

/** Deplo as a cube with its mark on the front. */
export function DeploCube({
  at: [x, y, z],
  size = 1,
  className,
  style,
}: {
  at: P;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <Box
      at={[x, y, z]}
      size={[size, size, size]}
      tone={DEPLO}
      className={className}
      style={style}
    >
      <Mark
        at={[x + 0.22 * size, y + size, z + 0.8 * size]}
        size={0.6 * size}
      />
    </Box>
  );
}
