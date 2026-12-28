import { Code, Globe } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Badge,
  Cylinder,
  DOTTED,
  FlatArt,
  INK,
  LIVE,
  Line,
  Mark,
  Plug,
  Rack,
  Tile,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { drift, enter, glide, loop } from "@/components/art/moves";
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

// How far the old panel's plug still has to go to reach Deplo's.
const REACH: Record<MigrationState, number> = {
  connect: 0,
  install: 5,
  review: 10,
  moving: 0,
  done: 0,
};

const FACE = 22;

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

// Down the belt, from the old panel into Deplo.
const ride = (delay: number) =>
  loop(
    "ride",
    { x: [0, 84], opacity: [0, 1, 1, 0] },
    {
      duration: 3.6,
      ease: "linear",
      delay,
      opacity: {
        times: [0, 0.15, 0.85, 1],
        duration: 3.6,
        repeat: Infinity,
        delay,
      },
    },
    { x: 42, opacity: 1 },
  );

// Placed by hand at each breakpoint.
export const GRAPHIC_SIZE =
  "h-auto w-full max-w-md xl:max-w-120 xl:-translate-x-px xl:-translate-y-2.5 2xl:max-w-127.5 2xl:-translate-x-1 2xl:-translate-y-4.5 3xl:max-w-142.25 3xl:translate-y-0";

export function MigrationGraphic({
  state = "connect",
  kind = null,
  className,
}: {
  state?: MigrationState;
  kind?: GraphicSource;
  className?: string;
}) {
  const t = useTranslations("migrations");
  const done = state === "done";
  const moving = state === "moving";
  const source = done || moving ? 18 : 24;
  return (
    <FlatArt
      label={graphicLabel(t, state, kind)}
      view="8 26 224 118"
      className={cn("h-32 w-auto", className)}
    >
      <Line d="M14 138H226" ink={INK.faint} />
      <Rack x={source} dash={done ? "3 3.5" : undefined} lit={done ? 0 : 4} />
      <SourceFace kind={kind} x={source + 25} done={done} />

      {done ? <Landed /> : moving ? <Belt /> : <Plugs reach={REACH[state]} />}
    </FlatArt>
  );
}

function Plugs({ reach }: { reach: number }) {
  return (
    <>
      <Rack x={166} ink={INK.text} led={LIVE} />
      <Mark x={191} y={46} size={19} />
      <Moving move={glide({ x: reach }, 0.7, [0.16, 1, 0.3, 1])}>
        <Moving move={drift(4, 0)}>
          <Line d="M60 104H97" />
          <Plug x={97} y={104} dir={1} prongs />
        </Moving>
      </Moving>
      <Rack x={24} />
      <Line d="M166 104H146" ink={LIVE} />
      <Plug x={146} y={104} dir={-1} ink={LIVE} fill={LIVE} />
    </>
  );
}

function Belt() {
  return (
    <>
      <Line d="M72 116H168" />
      {[82, 107, 133, 158].map((x) => (
        <circle key={x} cx={x} cy={123} r={5} stroke={INK.line} />
      ))}
      <Moving move={ride(0)}>
        <Cylinder x={78} y={114} w={18} h={22} />
      </Moving>
      <Moving move={ride(1.2)}>
        <Tile x={78} y={103} size={20} icon={Code} ink={LIVE} iconInk={LIVE} />
      </Moving>
      <Moving move={ride(2.4)}>
        <Tile x={78} y={103} size={20} icon={Globe} />
      </Moving>
      <Line d="M108 74h22m-7 -6l7 6l-7 6" ink={LIVE} />
      <Rack x={172} ink={INK.text} led={LIVE} />
      <Mark x={197} y={46} size={19} />
    </>
  );
}

function Landed() {
  return (
    <>
      <Line d="M78 102H104" dash={DOTTED} />
      <Rack x={112} ink={INK.text} led={LIVE} />
      <Mark x={137} y={46} size={19} />
      <Badge x={162} y={62} r={9} />
      {[
        <Cylinder key="data" x={184} y={138} />,
        <Tile key="site" x={211} y={126} size={23} icon={Globe} />,
        <Tile key="app" x={198} y={96} size={23} icon={Code} />,
      ].map((piece, i) => (
        <Moving
          key={piece.key}
          move={enter({ opacity: 0, y: -10 }, 0.45, 0.15 + i * 0.12)}
        >
          {piece}
        </Moving>
      ))}
    </>
  );
}

/** The old panel's own mark above its machine, or the one it could still turn out to be. */
function SourceFace({
  kind,
  x,
  done,
}: {
  kind: GraphicSource;
  x: number;
  done: boolean;
}) {
  if (kind === "unknown")
    return PICKABLE_KINDS.map((k, i) => (
      <Moving key={k} move={swap((-i * SWAP_HALF_MS) / 1000)}>
        <Face kind={k} x={x} className="text-foreground" />
      </Moving>
    ));
  return (
    <Moving
      key={kind ?? "panel"}
      move={enter({ opacity: 0, scale: 0.9 }, 0.42, 0, "easeOut")}
    >
      <Face
        kind={kind ?? "panel"}
        x={x}
        dim={done}
        className={done ? "text-border" : "text-foreground"}
      />
    </Moving>
  );
}

function Face({
  kind,
  x,
  dim = false,
  className,
}: {
  kind: MarkKind;
  x: number;
  dim?: boolean;
  className?: string;
}) {
  return (
    <g className={className}>
      <svg
        x={x - FACE / 2}
        y={46 - FACE / 2}
        width={FACE}
        height={FACE}
        viewBox={SOURCE_ART[kind].viewBox}
      >
        {markPaths(SOURCE_ART[kind], dim)}
      </svg>
    </g>
  );
}
