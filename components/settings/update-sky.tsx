"use client";

import * as React from "react";
import { cancelFrame, frame, useInView, useReducedMotion } from "motion/react";

// Drawn this small and stretched by the browser: the colour turns soft on its own.
const W = 96;
const H = 32;

// deplo.build's night: how high up the sky each colour sits, and the colour.
const RAMP = [
  [0, 0, 0, 0],
  [0.3, 6, 6, 31],
  [0.55, 29, 12, 69],
  [0.8, 74, 19, 80],
  [1, 138, 42, 58],
  [1.4, 226, 98, 66],
] as const;
const TOP = 0.24;

function paint(image: ImageData, t: number, swell: number, rise: number) {
  for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W;
    const lean =
      1 +
      0.3 * rise +
      swell *
        (0.17 * Math.sin(u * 3.1 + 3.6 + t * 0.32) +
          0.1 * Math.sin(u * 7.3 + 0.3 - t * 0.45) +
          0.3 * Math.exp(-(((u - 0.72) / 0.24) ** 2)));
    for (let y = 0; y < H; y++) {
      const p = Math.min((TOP + ((1 - TOP) * (y + 0.5)) / H) * lean, 1.4);
      const i = RAMP.findIndex(([at], n) => n > 0 && at >= p);
      const [from, ...a] = RAMP[i - 1];
      const [to, ...b] = RAMP[i];
      const mix = (p - from) / (to - from);
      for (let k = 0; k < 3; k++)
        image.data[(y * W + x) * 4 + k] = a[k] + (b[k] - a[k]) * mix;
      image.data[(y * W + x) * 4 + 3] = 255;
    }
  }
}

/** The dark theme's sky, over the still gradient of `.update-ground`: it rolls slowly and warms up as `rise` goes to 1. */
export function UpdateSky({ rise }: { rise: number }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const goal = React.useRef(rise);
  const sky = React.useRef({ t: 0, swell: 0, rise });
  const reduce = useReducedMotion();
  const seen = useInView(canvas);

  React.useEffect(() => {
    goal.current = rise;
  }, [rise]);

  React.useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !seen) return;
    const image = ctx.createImageData(W, H);
    if (reduce) {
      paint(image, 0, 1, rise);
      ctx.putImageData(image, 0, 0);
      return;
    }
    let wait = 0;
    const draw = ({ delta }: { delta: number }) => {
      wait += delta;
      if (wait < 30) return;
      const s = sky.current;
      s.t += Math.min(wait, 50) / 1000;
      s.swell += (1 - s.swell) * 0.03;
      s.rise += (goal.current - s.rise) * 0.03;
      wait = 0;
      paint(image, s.t, s.swell, s.rise);
      ctx.putImageData(image, 0, 0);
    };
    frame.update(draw, true);
    return () => cancelFrame(draw);
  }, [seen, reduce, reduce ? rise : 0]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <canvas
      ref={canvas}
      width={W}
      height={H}
      aria-hidden
      className="absolute inset-0 hidden size-full dark:block"
    />
  );
}
