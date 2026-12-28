"use client";

import * as React from "react";
import Image from "next/image";

import { cn } from "@/lib/utils";
import { UpdateSky } from "./update-sky";

// The drawing's own units: a digit's advance, a dot's, the letters' height.
const DIGIT = 152;
const DOT = 52;

/** Wide enough for the mark at the drawing's size: "1.0" fills half the window, a commit all of it. */
export const markWidth = (mark: string) =>
  [...mark].reduce((w, c) => w + (c === "." ? DOT : DIGIT), 0) - 26;

function Mark({ children }: { children: string }) {
  const width = markWidth(children);
  const id = React.useId();
  return (
    <svg
      viewBox={`0 0 ${width} 200`}
      aria-hidden
      className="absolute bottom-full left-1/2 w-[min(calc(var(--mark)*1.4),88%)] max-w-60 -translate-x-1/2 translate-y-[9%] overflow-visible opacity-55 @4xl:w-[min(var(--mark),88%)] @4xl:max-w-none dark:opacity-35"
      style={{ "--mark": `${(width / 6).toFixed(1)}%` } as React.CSSProperties}
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset=".25" stopColor="#fff" />
          <stop
            offset="1"
            className="[stop-color:#fff] dark:[stop-color:#f6a9b8]"
          />
        </linearGradient>
      </defs>
      <text
        x={width / 2 - 7}
        y="198"
        textAnchor="middle"
        fontSize="268"
        letterSpacing="-14"
        fill="none"
        stroke={`url(#${id})`}
        strokeWidth="2.5"
        strokeLinejoin="round"
        className="font-semibold"
      >
        {children}
      </text>
    </svg>
  );
}

const SHOT = "block h-auto w-full max-w-none";

/** The version in the night of deplo.build (dusk on the light theme), its number setting behind the panel. */
export function UpdateHero({
  mark,
  rise = 0,
  className,
  children,
}: {
  mark?: string;
  /** How far the update under way is, 0 to 1: the horizon climbs with it. */
  rise?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        "update-ground @container relative isolate overflow-hidden rounded-3xl",
        className,
      )}
    >
      <UpdateSky rise={rise} />
      <div className="relative @4xl:min-h-100">
        <div className="flex flex-col p-6 @4xl:min-h-100 @4xl:max-w-[28rem] @4xl:py-9 @4xl:ps-10 @4xl:pe-0">
          {children}
        </div>
        <div className="relative mx-6 mt-36 h-37.5 @4xl:absolute @4xl:inset-y-0 @4xl:end-10 @4xl:mx-0 @4xl:mt-55.5 @4xl:h-auto @4xl:w-[min(37.5rem,100%-31rem)]">
          {mark && <Mark>{mark}</Mark>}
          <div className="absolute start-0 top-0 w-full min-w-140 overflow-hidden rounded-t-2xl bg-background shadow-2xl ring-1 ring-border @4xl:min-w-0">
            <Image
              src="/updates/panel-light.webp"
              alt=""
              width={1280}
              height={753}
              unoptimized
              draggable={false}
              className={cn(SHOT, "dark:hidden")}
            />
            <Image
              src="/updates/panel-dark.webp"
              alt=""
              width={1280}
              height={753}
              unoptimized
              draggable={false}
              className={cn(SHOT, "hidden dark:block")}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
