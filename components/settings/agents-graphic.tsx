import { useTranslations } from "next-intl";

import {
  AgentTile,
  DeploTile,
  FlatArt,
  INFO,
  INK,
  Line,
} from "@/components/art/flat";
import { AGENTS, type AgentId } from "@/components/settings/mcp/agents";

const SEEN: [AgentId, number][] = [
  ["claude-web", 34],
  ["cursor", 80],
  ["chatgpt", 126],
];

/** Three agents, one switch, one Deplo: the team's own on and off. */
export function AgentsGraphic({ className }: { className?: string }) {
  const t = useTranslations("platform.teamAgents");
  return (
    <FlatArt label={t("art")} view="14 14 214 132" className={className}>
      <Line d="M51 34H72Q80 34 80 42V118Q80 126 72 126H51M51 80H94" />
      {SEEN.map(([id, y]) => (
        <AgentTile
          key={id}
          agent={AGENTS.find((a) => a.id === id)!}
          x={34}
          y={y}
          size={30}
        />
      ))}
      <rect x={94} y={64} width={58} height={32} rx={16} fill={INFO} />
      <circle cx={136} cy={80} r={11} fill={INK.page} />
      <Line d="M152 80H176" ink={INFO} />
      <DeploTile x={201} y={80} size={46} />
    </FlatArt>
  );
}
