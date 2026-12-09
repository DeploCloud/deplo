import type * as React from "react";
import { useTranslations } from "next-intl";
import {
  Box,
  Decal,
  FaceRect,
  IsoArt,
  IsoGrid,
  Path,
  Ring,
  UNIT,
  fit,
  floor,
  tone,
  type BoxShape,
  type P,
} from "@/components/iso/iso";
import { Iso } from "@/components/iso/iso-motion";
import {
  MARCH,
  blink,
  enter,
  glide,
  loop,
  track,
  wave,
} from "@/components/iso/moves";
import { DEPLO, Mark } from "@/components/iso/parts";
import { cn } from "@/lib/utils";
import type { SourceView } from "./source-step";
import type { MigrationPath, StepId } from "./steps";
import {
  markPaths,
  SOURCE_ART,
  PICKABLE_KINDS,
  SWAP_HALF_MS,
  type MarkKind,
  type SourceKind,
} from "./sources";

export type MigrationState =
  "connect" | "install" | "review" | "moving" | "done";

// null: any panel. "unknown": Other panels was picked, the scan has not named it yet.
export type GraphicSource = SourceKind | "unknown" | null;

export function graphicSource({
  step,
  view,
  path,
  kind,
  resumed,
}: {
  step: StepId;
  view: SourceView;
  path: MigrationPath;
  kind: SourceKind | null;
  resumed: boolean;
}): GraphicSource {
  if (!resumed && step === "source") return view === "sources" ? null : "deplo";
  if (path === "move") return "deplo";
  return kind ?? (!resumed && step === "connect" ? "unknown" : null);
}

type GraphicWords = ReturnType<typeof useTranslations<"migrations">>;

function graphicLabel(
  t: GraphicWords,
  state: MigrationState,
  kind: GraphicSource,
): string {
  if (kind === "unknown") return t("graphic.unknown");
  const source = !kind
    ? t("graphic.panel")
    : kind === "deplo"
      ? t("graphic.oldDeplo")
      : t(`source.${kind}.name`);
  return t(`graphic.${state}`, { source });
}

const CABLE_LEFT: Record<MigrationState, number> = {
  connect: 0.8,
  install: 0.6,
  review: 0.4,
  moving: 0,
  done: 0,
};

const PACKETS = 3;
const SOURCE: BoxShape = { at: [0, 3, 0], size: [2, 2, 2] };
const TARGET: BoxShape = { at: [3, 0, 0], size: [2, 2, 2] };
// Out of the source's side, round the corner, into Deplo's front.
const CABLE: P[] = [
  [2, 4, 0],
  [4, 4, 0],
  [4, 2, 0],
];
const MARK = 0.8;

// Out of the source, two nodes along x, round the corner, two nodes to Deplo.
const packet = (delay: number) =>
  loop(
    "packet",
    { x: [0, 96, 192, 192], y: [0, 55.4, 0, 0], opacity: [0, 1, 1, 0, 0] },
    {
      duration: 1.8,
      times: [0, 0.45, 0.8, 1],
      ease: "linear",
      delay,
      opacity: track([0, 0.1, 0.8, 0.9, 1]),
    },
    { opacity: 0 },
  );

// Before the scan the face shows what it could be: the two marks trade places, half a period apart.
const swap = (delay: number) => ({
  ...loop(
    "swap",
    { opacity: [1, 1, 0, 0, 1], scale: [1, 1, 0.55, 0.55, 1] },
    {
      duration: (2 * SWAP_HALF_MS) / 1000,
      times: [0, 0.4, 0.48, 0.92, 1],
      ease: "easeInOut",
      delay,
    },
    { opacity: 0 },
  ),
  initial: { opacity: 0 },
});

export function MigrationGraphic({
  state = "connect",
  kind = null,
  grid = false,
  className,
}: {
  state?: MigrationState;
  kind?: GraphicSource;
  grid?: boolean;
  className?: string;
}) {
  const t = useTranslations("migrations");
  const done = state === "done";
  const moving = state === "moving";
  const cable = done ? "var(--success)" : "var(--info)";
  const rail = (
    <Path
      points={CABLE}
      className="stroke-ring"
      strokeWidth="1.5"
      strokeDasharray="2 6"
    />
  );
  return (
    <IsoArt
      label={graphicLabel(t, state, kind)}
      view={fit([SOURCE, TARGET, { at: [0, 0, 0], size: [4.3, 4.3, 0] }])}
      className={cn("h-32 w-auto", className)}
    >
      {grid ? (
        // The grid is the floor here: the machines stand on its whole steps.
        <IsoGrid at={[2.5, 2.5, 0]} radius={420} />
      ) : (
        <>
          <Box at={[-0.3, 2.7, 0]} size={[2.6, 2.6, 0]} tone={floor} />
          <Box at={[2.7, -0.3, 0]} size={[2.6, 2.6, 0]} tone={floor} />
        </>
      )}

      <Machine box={SOURCE} lit={!done}>
        <Decal face="left" at={[1 - MARK / 2, 5, 1.25 + MARK / 2]}>
          {kind === "unknown" ? (
            PICKABLE_KINDS.map((k, i) => (
              <Iso key={k} move={swap((-i * SWAP_HALF_MS) / 1000)}>
                <SourceFace kind={k} className="text-foreground" />
              </Iso>
            ))
          ) : (
            <Iso
              key={kind ?? "panel"}
              move={enter({ opacity: 0, scale: 0.9 }, 0.42, 0, "easeOut")}
            >
              <SourceFace
                kind={kind ?? "panel"}
                dim={done}
                className={done ? "text-border" : "text-foreground"}
              />
            </Iso>
          )}
        </Decal>
      </Machine>

      <Machine box={TARGET} tone={DEPLO} lit={done}>
        <Mark at={[4 - MARK / 2, 2, 1.25 + MARK / 2]} size={MARK} />
      </Machine>
      {done && (
        <Iso move={wave(2.6)}>
          <Ring at={[3, 0, 2]} size={[2, 2, 0]} color="var(--success)" />
        </Iso>
      )}

      {done ? rail : <Iso move={MARCH}>{rail}</Iso>}
      {/* The cable's length is a fact about the step, so it eases there rather than loops. */}
      <Iso
        move={glide(
          { strokeDashoffset: CABLE_LEFT[state] },
          0.7,
          [0.16, 1, 0.3, 1],
        )}
      >
        <Path
          points={CABLE}
          pathLength={1}
          strokeDasharray="1 1"
          stroke={cable}
          strokeWidth="2"
        />
      </Iso>
      {moving &&
        Array.from({ length: PACKETS }, (_, i) => (
          <Iso key={i} move={packet(i * 0.6)}>
            <Box
              at={[1.85, 3.85, 0]}
              size={[0.3, 0.3, 0.3]}
              tone={tone("var(--warning)")}
            />
          </Iso>
        ))}

      <FaceRect
        box={SOURCE}
        face="right"
        u={[0.4, 0.6]}
        v={[0.03, 0.15]}
        fill={done ? "var(--success)" : "var(--iso-left)"}
        stroke="var(--ring)"
      />
      <FaceRect
        box={TARGET}
        face="left"
        u={[0.4, 0.6]}
        v={[0.03, 0.15]}
        fill={cable}
        stroke={DEPLO.stroke}
      />
    </IsoArt>
  );
}

/** A server: its face on top, a status light and a slot below it. */
function Machine({
  box,
  tone: t,
  lit,
  children,
}: {
  box: BoxShape;
  tone?: typeof DEPLO;
  lit: boolean;
  children: React.ReactNode;
}) {
  const brand = t === DEPLO;
  const light = (
    <FaceRect
      box={box}
      face="left"
      u={[0.12, 0.2]}
      v={[0.36, 0.44]}
      fill={lit ? "var(--success)" : brand ? DEPLO.stroke : "var(--border)"}
    />
  );
  return (
    <Box {...box} tone={t}>
      {children}
      {lit && !brand ? <Iso move={blink()}>{light}</Iso> : light}
      <FaceRect
        box={box}
        face="left"
        u={[0.3, 0.88]}
        v={[0.38, 0.42]}
        fill={brand ? DEPLO.stroke : "var(--border)"}
      />
    </Box>
  );
}

function SourceFace({
  kind,
  dim = false,
  className,
}: {
  kind: MarkKind;
  dim?: boolean;
  className?: string;
}) {
  const side = MARK * UNIT;
  return (
    <g className={className} stroke="none">
      <svg width={side} height={side} viewBox={SOURCE_ART[kind].viewBox}>
        {markPaths(SOURCE_ART[kind], dim)}
      </svg>
    </g>
  );
}
