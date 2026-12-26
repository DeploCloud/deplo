"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { veilProps } from "@/components/templates/veil";
import { AGENTS, useAgentLabel, type AgentDef, type AgentId } from "../agents";
import { StepShell } from "./step-shell";

export function AgentStep({
  agentId,
  canConnect,
  onPick,
}: {
  agentId: AgentId | null;
  canConnect: boolean;
  onPick: (id: AgentId) => void;
}) {
  const t = useTranslations("mcp");
  return (
    <StepShell title={t("picker.title")} lead={t("picker.lead")} fill>
      <div
        role="radiogroup"
        aria-label={t("steps.agent")}
        className="grid w-full gap-2 sm:grid-cols-2 xl:flex-1"
      >
        {AGENTS.map((a) => (
          <AgentCard
            key={a.id}
            agent={a}
            selected={agentId === a.id}
            canConnect={canConnect}
            onSelect={() => onPick(a.id)}
            manual={a.id === "other"}
          />
        ))}
      </div>
    </StepShell>
  );
}

export function AgentMark({
  agent,
  size = "sm",
  className,
}: {
  agent: AgentDef;
  size?: "sm" | "lg";
  className?: string;
}) {
  const Icon = agent.icon;
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md ring-1 ring-border",
        size === "lg" ? "size-10" : "size-8",
        !agent.brand && "bg-surface-strong text-muted-foreground",
        className,
      )}
      style={
        agent.brand
          ? { backgroundColor: agent.brand.bg, color: agent.brand.fg }
          : undefined
      }
    >
      <Icon className={size === "lg" ? "size-5" : "size-4"} />
    </span>
  );
}

export function AgentCard({
  agent,
  selected,
  canConnect,
  onSelect,
  manual = false,
}: {
  agent: AgentDef;
  selected: boolean;
  canConnect: boolean;
  onSelect: () => void;
  // The hand-configured fallback: dashed, so it does not read as one more product.
  manual?: boolean;
}) {
  const t = useTranslations("mcp");
  const label = useAgentLabel();
  const blocked = !canConnect;
  const veil = veilProps(agent.veil, selected ? "on" : "hover");

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={blocked}
      onClick={onSelect}
      style={veil.style}
      className={cn(
        "flex w-full items-start gap-3 rounded-xl border p-3 text-left backdrop-blur-lg transition-colors min-[1400px]:px-4 xl:items-center",
        manual && "border-dashed",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        selected
          ? "border-primary ring-1 ring-primary/60"
          : "border-border hover:border-foreground/20",
        veil.className,
      )}
    >
      <AgentMark
        agent={agent}
        className="min-[1400px]:size-10 min-[1400px]:[&>svg]:size-5"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label(agent)}</span>
        <span className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">
          {blocked ? t("picker.blocked") : t(`agents.${agent.id}.blurb`)}
        </span>
      </span>
    </button>
  );
}
