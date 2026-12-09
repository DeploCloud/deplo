"use client";

import { ExternalLink, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { CodeBlock, CommandLine } from "@/components/shared/code-block";
import {
  MCP_SERVER,
  TOKEN_PLACEHOLDER,
  useAgentLabel,
  type AgentDef,
} from "../agents";
import { AgentMark } from "./agent-picker";
import { StepShell } from "./step-shell";
import { Spinner } from "@/components/ui/spinner";

export function ConnectStep({
  agent,
  web,
  https,
  url,
  secret,
  gaveUp,
  onCheckAgain,
  onDone,
  onBack,
}: {
  agent: AgentDef;
  web: boolean;
  https: boolean;
  url: string;
  secret: string | null;
  gaveUp: boolean;
  onCheckAgain: () => void;
  onDone: () => void;
  onBack: () => void;
}) {
  const t = useTranslations("mcp");
  const tc = useTranslations("common");
  const name = useAgentLabel()(agent);
  const hint = t(`agents.${agent.id}.hint`, { server: MCP_SERVER });
  return (
    <StepShell
      mark={<AgentMark agent={agent} size="lg" />}
      title={
        web ? t("connect.webTitle", { agent: name }) : t("connect.tokenTitle")
      }
      lead={web ? hint : t("connect.tokenLead")}
      action={
        <>
          <Button variant="outline" className="mr-auto" onClick={onBack}>
            {tc("back")}
          </Button>
          {gaveUp ? (
            <Button variant="outline" onClick={onCheckAgain}>
              {t("connect.checkAgain")}
            </Button>
          ) : (
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              {t("connect.waiting", { agent: name })}
            </span>
          )}
          <Button onClick={onDone}>{tc("done")}</Button>
        </>
      }
    >
      <div className="w-full space-y-3 text-left">
        {agent.form === "command" ? (
          <CommandLine
            command={agent.snippet({
              url,
              token: secret ?? TOKEN_PLACEHOLDER,
            })}
          />
        ) : (
          <CodeBlock
            code={agent.snippet({
              url,
              token: secret ?? TOKEN_PLACEHOLDER,
            })}
            filename={agent.file}
            language={agent.language}
          />
        )}
        <p className="text-xs text-muted-foreground">
          {web ? t("connect.webNote") : hint}
        </p>

        {web && !https && (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-[var(--warning)]" />
            <span>{t("connect.httpsOnly", { agent: name })}</span>
          </p>
        )}
        <a
          href={agent.docsUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {t("connect.docs", { agent: name })}
          <ExternalLink className="size-3" />
        </a>

        {gaveUp && (
          <p className="text-sm text-muted-foreground">
            {t("connect.notHeard", { agent: name })}
          </p>
        )}
      </div>
    </StepShell>
  );
}
