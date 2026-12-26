import {
  Braces,
  Database,
  Globe,
  Rocket,
  ScrollText,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AgentTile,
  Badge,
  DeploTile,
  DOTTED,
  FlatArt,
  INK,
  LIVE,
  Line,
  Tile,
} from "@/components/art/flat";
import { Moving } from "@/components/art/move";
import { drift, enter, march } from "@/components/art/moves";
import { cn } from "@/lib/utils";
import { AGENTS, type AgentDef, type AgentId } from "./agents";

export type ConnectState = "idle" | "picked" | "reaching" | "connected";

type Loose = {
  id: AgentId;
  x: number;
  y: number;
  size: number;
  tilt: number;
  wire: string;
};

// Loose around Deplo, no two in a row.
const LOOSE: Loose[] = [
  {
    id: "claude-web",
    x: 74,
    y: 74,
    size: 72,
    tilt: -9,
    wire: "M108 92Q150 104 182 150",
  },
  {
    id: "vscode",
    x: 262,
    y: 42,
    size: 52,
    tilt: 7,
    wire: "M258 70Q250 104 232 138",
  },
  {
    id: "chatgpt",
    x: 384,
    y: 122,
    size: 62,
    tilt: -6,
    wire: "M352 128Q300 128 258 164",
  },
  {
    id: "cursor",
    x: 40,
    y: 214,
    size: 50,
    tilt: 11,
    wire: "M67 212Q120 214 176 192",
  },
  {
    id: "windsurf",
    x: 138,
    y: 318,
    size: 56,
    tilt: 6,
    wire: "M146 288Q158 252 194 218",
  },
  {
    id: "gemini-cli",
    x: 326,
    y: 288,
    size: 68,
    tilt: -11,
    wire: "M304 260Q286 222 252 200",
  },
];

// What an agent does in Deplo, along the wire it reaches it by.
const TOOLS: [LucideIcon, number, number, number, number][] = [
  [Rocket, 176, 103, 40, -12],
  [Globe, 232, 177, 34, 9],
  [ScrollText, 196, 259, 44, 7],
  [Database, 276, 91, 32, 12],
  [Braces, 270, 271, 32, -10],
];
const WIRE = "M112 195C160 105 200 235 300 173";

export function ConnectGraphic({
  state = "idle",
  agent,
  className,
}: {
  state?: ConnectState;
  agent?: AgentDef | null;
  className?: string;
}) {
  const t = useTranslations("mcp.art");
  return (
    <FlatArt
      label={t(state)}
      view="0 0 432 360"
      className={cn("h-32 w-auto", className)}
    >
      {state === "idle" || !agent ? (
        <Around />
      ) : (
        <Moving key="wired" move={enter({ opacity: 0 }, 0.3)}>
          <Wired agent={agent} state={state} />
        </Moving>
      )}
    </FlatArt>
  );
}

/** Every agent Deplo talks to, none of them picked yet. */
function Around() {
  return (
    <>
      {LOOSE.map(({ id, x, y, size, tilt, wire }, i) => (
        <g key={id}>
          <Line d={wire} dash={DOTTED} ink={INK.text} />
          <g transform={`rotate(${tilt} ${x} ${y})`}>
            <Moving move={drift(0, -4, 2.4 + (i % 3) * 0.5, i * 0.35)}>
              <AgentTile
                agent={AGENTS.find((a) => a.id === id)!}
                x={x}
                y={y}
                size={size}
              />
            </Moving>
          </g>
        </g>
      ))}
      <DeploTile x={216} y={178} size={68} />
    </>
  );
}

/** The one agent being connected, its wire to Deplo and the tools it is about to hold. */
function Wired({ agent, state }: { agent: AgentDef; state: ConnectState }) {
  const live = state === "connected";
  const wire = <Line d={WIRE} dash={DOTTED} ink={live ? LIVE : INK.text} />;
  return (
    <>
      {state === "picked" ? (
        wire
      ) : (
        <Moving move={march(6.1, 0.5)}>{wire}</Moving>
      )}
      {TOOLS.map(([icon, x, y, size, tilt]) => (
        <g key={x} transform={`rotate(${tilt} ${x} ${y})`}>
          <Tile x={x} y={y} size={size} icon={icon} fill={INK.page} />
        </g>
      ))}
      <g transform="rotate(-8 66 195)">
        <AgentTile agent={agent} x={66} y={195} size={88} />
      </g>
      <g transform="rotate(5 350 169)">
        <DeploTile x={350} y={169} size={100} />
        {live && <Badge x={396} y={123} r={15} />}
      </g>
    </>
  );
}
