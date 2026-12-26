"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { setSearchParam, useInitialParam, useUrlStep } from "@/lib/wizard-step";
import { toast } from "sonner";
import { WizardStepper } from "@/components/shared/wizard-stepper";
import type { ScopeSelection } from "@/components/settings/tokens/scope-picker/selection";
import { gqlAction } from "@/lib/graphql-client";
import { TOKEN_PRESETS, tokenPreset } from "@/lib/token-presets";
import type { Capability } from "@/lib/types/identity";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import { AGENTS, useAgentLabel, type AgentId } from "../agents";
import { ConnectGraphic, type ConnectState } from "../connect-graphic";
import { cn } from "@/lib/utils";
import { FillScreen } from "@/components/shared/fill-screen";
import { ConfettiBurst } from "@/components/shared/confetti-burst";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { usePoll } from "@/components/shared/use-poll";
import { UnsavedChangesGuard } from "@/components/apps/unsaved-changes-guard";
import { POLL_LIMIT, POLL_MS, probe } from "./connection-probe";
import { AgentStep } from "./agent-picker";
import { ConnectStep } from "./connect-step";
import { DoneStep } from "./done-step";
import { EnableStep } from "./enable-step";
import { PermissionsStep } from "./permissions-step";
import { AccessDialog, PermissionsDialog } from "./token-dialogs";

type StepId = "enable" | "agent" | "permissions" | "connect" | "done";

const MCP_PRESET = TOKEN_PRESETS.find((p) => p.id === "mcp")!;

export function ConnectWizard({
  mcpEnabled,
  canConnect,
  canManageTeam,
  teamName,
  publicUrl,
  tree,
  connectedIds,
}: {
  mcpEnabled: boolean;
  canConnect: boolean;
  canManageTeam: boolean;
  teamName: string;
  publicUrl: string;
  tree: ScopeTreeTeam[];
  connectedIds: string[];
}) {
  const router = useRouter();
  const host = publicUrl.replace(/\/+$/, "") || "https://your-deplo-host";
  const url = `${host}/api/mcp`;
  const https = url.startsWith("https://");
  const [runId, setRunId] = React.useState(0);

  return (
    <WizardRun
      key={runId}
      mcpEnabled={mcpEnabled}
      canConnect={canConnect}
      canManageTeam={canManageTeam}
      teamName={teamName}
      url={url}
      https={https}
      tree={tree}
      connectedIds={connectedIds}
      onRestart={() => {
        setSearchParam("step", null);
        setSearchParam("agent", null);
        setSearchParam("preset", null);
        setRunId((n) => n + 1);
      }}
      onRefresh={() => router.refresh()}
    />
  );
}

function WizardRun({
  mcpEnabled,
  canConnect,
  canManageTeam,
  teamName,
  url,
  https,
  tree,
  connectedIds,
  onRestart,
  onRefresh,
}: {
  mcpEnabled: boolean;
  canConnect: boolean;
  canManageTeam: boolean;
  teamName: string;
  url: string;
  https: boolean;
  tree: ScopeTreeTeam[];
  connectedIds: string[];
  onRestart: () => void;
  onRefresh: () => void;
}) {
  const t = useTranslations("mcp");
  const label = useAgentLabel();
  const [enabled, setEnabled] = React.useState(mcpEnabled);
  const { step, setStep, settle } = useUrlStep<StepId>(
    mcpEnabled ? "agent" : "enable",
  );
  const agentParam = useInitialParam("agent");
  const [agentId, setAgentId] = React.useState<AgentId | null>(() =>
    canConnect ? (AGENTS.find((a) => a.id === agentParam)?.id ?? null) : null,
  );
  React.useEffect(() => setSearchParam("agent", agentId), [agentId]);
  const [pending, setPending] = React.useState(false);

  const [name, setName] = React.useState(() => {
    const picked = AGENTS.find((a) => a.id === agentId);
    return picked ? label(picked) : "";
  });
  const presetParam = useInitialParam("preset");
  // A link may preselect a template, never Root access.
  const [caps, setCaps] = React.useState<Capability[]>(() => {
    const linked = tokenPreset(presetParam ?? "");
    return linked && linked.id !== "root"
      ? linked.capabilities
      : MCP_PRESET.capabilities;
  });
  const [expiry, setExpiry] = React.useState("90");
  const [scope, setScope] = React.useState<ScopeSelection>({
    teamIds: [],
    projectIds: [],
    folderIds: [],
    appIds: [],
  });
  const [editing, setEditing] = React.useState<null | "permissions" | "access">(
    null,
  );

  const [secret, setSecret] = React.useState<string | null>(null);
  const [tokenId, setTokenId] = React.useState<string | null>(null);
  const [connected, setConnected] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [round, setRound] = React.useState(0);
  const [known] = React.useState(connectedIds);

  const agent = agentId ? AGENTS.find((a) => a.id === agentId)! : null;
  const web = agent?.kind === "web";
  const minted = secret !== null;

  usePoll(
    async (signal) => {
      if (!agent) return false;
      const hit = await probe(agent.kind, tokenId, known, signal);
      if (signal.aborted) return;
      if (!hit) {
        setAttempt((n) => n + 1);
        return;
      }
      setConnected(true);
      setStep("done");
      onRefresh();
      return false;
    },
    POLL_MS,
    {
      enabled:
        Boolean(agent) &&
        !connected &&
        attempt < POLL_LIMIT &&
        (step === "connect" || step === "done"),
      immediate: false,
      key: `${agent?.id}:${tokenId}:${round}`,
    },
  );

  const gaveUp = !connected && attempt >= POLL_LIMIT;
  const [discarding, setDiscarding] = React.useState(false);
  function checkAgain() {
    setAttempt(0);
    setRound((n) => n + 1);
  }

  const steps: StepId[] = [
    ...(mcpEnabled ? [] : (["enable"] as StepId[])),
    "agent",
    ...(agent && !web ? (["permissions"] as StepId[]) : []),
    "connect",
    "done",
  ];
  const valid: Record<StepId, boolean> = {
    enable: enabled,
    agent: agent !== null,
    // Done only once the token exists: Connect has nothing to show before it.
    permissions: minted,
    connect: web || minted,
    done: false,
  };
  const reach = (s: StepId) =>
    s === "done"
      ? connected
      : minted
        ? s === "connect"
        : steps.slice(0, steps.indexOf(s)).every((p) => valid[p]);
  settle(steps, reach);

  function back() {
    if (step === "connect" && minted) setDiscarding(true);
    else setStep(steps[steps.indexOf(step) - 1]);
  }

  // Going back past a minted token deletes it, so no unused credential is left behind.
  async function discardToken() {
    const res = await gqlAction(
      /* GraphQL */ `
        mutation DiscardMcpToken($id: ID!) {
          revokeToken(id: $id)
        }
      `,
      { id: tokenId },
    );
    if (res.ok) {
      setSecret(null);
      setTokenId(null);
      setAttempt(0);
      setStep("permissions");
      onRefresh();
    }
    return res;
  }

  function pick(id: AgentId) {
    const next = AGENTS.find((a) => a.id === id)!;
    setAgentId(id);
    setName((current) =>
      current === "" || AGENTS.some((a) => label(a) === current)
        ? label(next)
        : current,
    );
    setStep(next.kind === "web" ? "connect" : "permissions");
  }

  async function turnOn() {
    setPending(true);
    const res = await gqlAction(
      /* GraphQL */ `
        mutation TurnOnMcp {
          setMcpSettings(enabled: true) {
            enabled
          }
        }
      `,
      {},
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setEnabled(true);
    setStep("agent");
    onRefresh();
  }

  async function createToken() {
    setPending(true);
    const res = await gqlAction<
      { createToken: { raw: string; token: { id: string } } },
      { raw: string; id: string }
    >(
      /* GraphQL */ `
        mutation CreateMcpToken($input: CreateTokenInput!) {
          createToken(input: $input) {
            raw
            token {
              id
            }
          }
        }
      `,
      {
        input: {
          name: name.trim(),
          capabilities: caps,
          teamIds: scope.teamIds,
          projectIds: scope.projectIds,
          folderIds: scope.folderIds,
          appIds: scope.appIds,
          mcpAgent: agentId,
          expiresAt:
            expiry === "never"
              ? null
              : new Date(
                  Date.now() + Number(expiry) * 86_400_000,
                ).toISOString(),
        },
      },
      (d) => ({ raw: d.createToken.raw, id: d.createToken.token.id }),
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    if (!res.data) return;
    setSecret(res.data.raw);
    setTokenId(res.data.id);
    setStep("connect");
    onRefresh();
  }

  const scene: ConnectState = connected
    ? "connected"
    : step === "done" || step === "connect"
      ? "reaching"
      : agent
        ? "picked"
        : "idle";

  if (step === "done" && agent)
    return (
      <DoneStep agent={agent} connected={connected} onRestart={onRestart} />
    );

  return (
    <WizardFrame
      graphic={
        <>
          <ConnectGraphic
            state={scene}
            agent={agent}
            className="h-auto w-72 xl:w-full xl:max-w-108"
          />
          {connected && <ConfettiBurst className="top-28" />}
        </>
      }
    >
      <WizardColumn wide={step === "agent"}>
        <WizardStepper
          steps={steps.map((id) => ({ id, label: t(`steps.${id}`) }))}
          current={step}
          reachable={reach}
          onSelect={setStep}
        />

        <div className="xl:flex xl:flex-1 xl:flex-col">
          {step === "enable" && (
            <EnableStep
              teamName={teamName}
              canManageTeam={canManageTeam}
              pending={pending}
              onTurnOn={turnOn}
            />
          )}

          {step === "agent" && (
            <AgentStep
              agentId={agentId}
              canConnect={canConnect}
              onPick={pick}
            />
          )}

          {step === "permissions" && agent && (
            <PermissionsStep
              agent={agent}
              tree={tree}
              name={name}
              caps={caps}
              scope={scope}
              expiry={expiry}
              pending={pending}
              canConnect={canConnect}
              onName={setName}
              onExpiry={setExpiry}
              onEdit={setEditing}
              onCreate={createToken}
              onBack={back}
            />
          )}

          {step === "connect" && agent && (
            <ConnectStep
              agent={agent}
              web={web}
              https={https}
              url={url}
              secret={secret}
              gaveUp={gaveUp}
              onCheckAgain={checkAgain}
              onDone={() => setStep("done")}
              onBack={back}
            />
          )}
        </div>
      </WizardColumn>

      <ConfirmAction
        open={discarding}
        onOpenChange={setDiscarding}
        title={t("discard.title")}
        description={t.rich("discard.body", {
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={t("discard.consequence")}
        confirmLabel={t("discard.confirm")}
        successMessage={t("discard.done")}
        onConfirm={discardToken}
      />

      <UnsavedChangesGuard
        when={minted && !connected}
        title={t("leave.title")}
        description={t("leave.description")}
        confirmLabel={t("leave.confirm")}
        cancelLabel={t("leave.cancel")}
      />

      <PermissionsDialog
        open={editing === "permissions"}
        onOpenChange={(open) => setEditing(open ? "permissions" : null)}
        agent={agent}
        caps={caps}
        onCaps={setCaps}
      />

      <AccessDialog
        open={editing === "access"}
        onOpenChange={(open) => setEditing(open ? "access" : null)}
        agent={agent}
        tree={tree}
        scope={scope}
        onScope={setScope}
      />
    </WizardFrame>
  );
}

function WizardFrame({
  graphic,
  children,
}: {
  graphic: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <FillScreen className="grid content-start gap-8 xl:grid-cols-[minmax(0,1fr)_clamp(24rem,30vw,36rem)] xl:content-stretch xl:gap-12">
      <div className="relative order-first flex justify-center pt-2 xl:sticky xl:top-24 xl:order-last xl:self-center">
        {graphic}
      </div>
      <div className="relative z-10 min-w-0 xl:flex xl:flex-col">
        {children}
      </div>
    </FillScreen>
  );
}

function WizardColumn({
  wide,
  inert,
  children,
}: {
  wide: boolean;
  inert?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      inert={inert}
      className={cn(
        "max-w-xl min-w-0 space-y-6 xl:flex xl:w-full xl:flex-1 xl:flex-col",
        wide && "xl:max-w-2xl",
      )}
    >
      {children}
    </div>
  );
}

const SKELETON_STEPS: StepId[] = ["agent", "connect", "done"];

// MCP is on for a new team, so the agent picker is the step most visits land on.
export function ConnectWizardSkeleton() {
  const t = useTranslations("mcp.steps");
  return (
    <WizardFrame
      graphic={
        <ConnectGraphic
          state="idle"
          className="h-auto w-72 xl:w-full xl:max-w-108"
        />
      }
    >
      <WizardColumn wide inert>
        <WizardStepper
          steps={SKELETON_STEPS.map((id) => ({ id, label: t(id) }))}
          current="agent"
          reachable={(s) => s === "agent"}
          onSelect={() => {}}
        />
        <div className="xl:flex xl:flex-1 xl:flex-col">
          <AgentStep agentId={null} canConnect onPick={() => {}} />
        </div>
      </WizardColumn>
    </WizardFrame>
  );
}
