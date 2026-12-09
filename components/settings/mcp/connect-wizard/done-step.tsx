"use client";

import Link from "@/components/ui/link";
import { Check, KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ConfettiBurst } from "@/components/shared/confetti-burst";
import { ConnectGraphic } from "../connect-graphic";
import { useAgentLabel, type AgentDef } from "../agents";

export function DoneStep({
  agent,
  connected,
  onRestart,
}: {
  agent: AgentDef;
  connected: boolean;
  onRestart: () => void;
}) {
  const t = useTranslations("mcp.done");
  const nav = useTranslations("shell.nav.label");
  const tc = useTranslations("common");
  const name = useAgentLabel()(agent);
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-6 text-center">
      {connected && <ConfettiBurst rain className="z-50" count={60} />}

      <ConnectGraphic
        state={connected ? "connected" : "reaching"}
        agent={agent}
        className="h-64 w-auto sm:h-80"
      />

      <div>
        <h2 className="text-xl font-semibold">
          {connected ? t("connected") : t("setUp", { agent: name })}
        </h2>
        <p className="mt-1 text-sm text-balance text-muted-foreground">
          {connected ? t("connectedLead") : t("waitingLead", { agent: name })}
        </p>
      </div>

      <div className="flex w-full flex-wrap items-center justify-end gap-3">
        <Button asChild variant="outline" className="mr-auto">
          <Link href="/settings/tokens">
            <KeyRound className="size-4" />
            {nav("apiTokens")}
          </Link>
        </Button>
        <Button onClick={onRestart}>
          <Check className="size-4" />
          {tc("done")}
        </Button>
      </div>
    </div>
  );
}
