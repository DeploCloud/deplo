"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { useUrlStep } from "@/lib/wizard-step";
import { cn } from "@/lib/utils";

import { TEAM_HEADER } from "@/lib/team-path";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { LeftoverDiskGraphic } from "@/components/takeover/leftover-disk-graphic";
import { WizardStepper } from "@/components/shared/wizard-stepper";
import { UnsavedChangesGuard } from "@/components/apps/unsaved-changes-guard";
import { InstallStep } from "../install-step/install-step";
import {
  graphicSource,
  MigrationGraphic,
  type MigrationState,
} from "../migration-graphic";
import { type SourceKind } from "../sources";
import { ReviewStep } from "../review-step";
import { PeopleStep } from "../people-step";
import { hasMigrationPeople } from "../people";
import { MigrationConsole } from "../migration-console";
import { ChooseStep } from "../choose-step";
import {
  SourceStep,
  type MoveContext,
  type SourcePick,
  type SourceView,
} from "../source-step";
import {
  reviewShows,
  stepAfterReport,
  stepReachable,
  stepsFor,
  type MigrationPath,
  type StepId,
  type TakeoverMode,
} from "../steps";
import { useMoveIn } from "@/components/deplo-move/use-move-in";
import {
  MoveConnectStep,
  MoveReviewStep,
} from "@/components/deplo-move/move-in-steps";
import {
  TakeoverStep,
  type TakeoverState,
} from "@/components/takeover/takeover-actions";
import { teamsAfter } from "../queue";
import { type ImportRun, type ServerChoice, type TargetTeam } from "../types";
import { ABANDON } from "./operations";
import { lastStep, NO_PROGRESS } from "./session";
import { useSourceQueue } from "./use-source-queue";
import { useMigrationRun } from "./use-migration-run";
import { ConnectStep } from "./connect-step";
import { MovingPanel } from "./moving-panel";
import { ReportCard } from "./report-card";
import { DoneStep } from "./done-step";

function stepForHandover(
  state: Exclude<TakeoverState, "cancelled"> | undefined,
): StepId | null {
  if (!state || state === "pending") return null;
  return state === "removed" ? "done" : "takeover";
}

export function MigrationWizard({
  teamId,
  targetTeams,
  servers,
  buildServers,
  isInstanceAdmin,
  canExposePorts,
  resumable,
  sameMachineHost,
  prefill = null,
  takeover = null,
  preflight = null,
  startOnTakeover = false,
  move = null,
}: {
  teamId: string;
  targetTeams: TargetTeam[];
  servers: ServerChoice[];
  buildServers: ServerChoice[];
  isInstanceAdmin: boolean;
  canExposePorts: boolean;
  resumable: ImportRun | null;
  sameMachineHost: string;
  prefill?: { url: string; kind: SourceKind } | null;
  takeover?: {
    platformLabel: string;
    state: Exclude<TakeoverState, "cancelled">;
    finishedRunId: string | null;
    finalUrl: string;
    error: string | null;
    dataLoss: string[];
  } | null;
  preflight?: React.ReactNode;
  startOnTakeover?: boolean;
  move?: MoveContext | null;
}) {
  const router = useRouter();
  const isTakeover = takeover != null;
  const [mode, setMode] = React.useState<TakeoverMode | null>(() => {
    if (!isTakeover) return "migrate";
    if (startOnTakeover || resumable != null || takeover.finishedRunId != null)
      return "migrate";
    return takeover.state === "pending" ? null : "clean";
  });
  const { step, setStep, settle } = useUrlStep<StepId>(
    () =>
      stepForHandover(takeover?.state) ??
      (mode == null
        ? "choose"
        : startOnTakeover
          ? "takeover"
          : isTakeover
            ? "connect"
            : "source"),
  );
  const [path, setPath] = React.useState<MigrationPath>("import");
  const [sourceView, setSourceView] = React.useState<SourceView>(() =>
    move?.openOutbound || move?.source ? "out" : "sources",
  );
  const moveIn = useMoveIn();
  /* eslint-disable react-hooks/refs -- deliberate render-phase adjustment; the rule
     only bailed before because the pre-split component was too large to analyse. */
  const seenHandover = React.useRef(takeover?.state);
  if (takeover && takeover.state !== seenHandover.current) {
    seenHandover.current = takeover.state;
    const forced = stepForHandover(takeover.state);
    if (forced) setStep(forced);
  }
  /* eslint-enable react-hooks/refs */

  const source = useSourceQueue({
    teamId,
    targetTeams,
    servers,
    buildServers,
    prefill,
    resumable,
    setStep,
  });
  const {
    url,
    setUrl,
    apiKey,
    setApiKey,
    scanning,
    queue,
    queueRef,
    updateQueue,
    at,
    adding,
    plan,
    forcedKind,
    setForcedKind,
    scanError,
    pendingMachines,
    setPendingMachines,
    attemptedMachines,
    chosen,
    setChosen,
    placements,
    setPlacements,
    sourcesTeam,
    uncovered,
    kind,
    machinesReady,
    reviewGroups,
    submitConnect,
    identifyAndAdd,
    retargetAt,
    setTeamImage,
    machineResolved,
  } = source;

  const afterRun = React.useCallback(
    (hasPeople: boolean): StepId =>
      isTakeover
        ? "review"
        : stepAfterReport(isInstanceAdmin && hasPeople, false),
    [isTakeover, isInstanceAdmin],
  );

  const run = useMigrationRun({
    teamId,
    resumable,
    source,
    setStep,
    afterRun,
  });
  const {
    sessionRuns,
    runId,
    adoptedId,
    report,
    failure,
    setFailure,
    running,
    starting,
    liveCopy,
    setLiveCopy,
    undoing,
    logOpen,
    setLogOpen,
    feed,
    awaitingRun,
    peopleGroups,
    teamReports,
    totals,
    consoleRuns,
    lastSourcesTeam,
    movingTeam,
    startChain,
    stopRun,
    closeReport,
    resetToStart,
    forgetQueue,
  } = run;

  const teamsLeft =
    sessionRuns.length > 0
      ? sessionRuns.filter((r) => r.status === "queued").length
      : teamsAfter(queue, at);

  const showPeople = isInstanceAdmin && hasMigrationPeople(sessionRuns);
  const STEPS = React.useMemo(
    () => stepsFor(showPeople, isTakeover, mode, path),
    [showPeople, isTakeover, mode, path],
  );

  function pickSource(pick: SourcePick) {
    setPath(pick === "deplo-move" ? "move" : "import");
    const current: SourcePick =
      forcedKind === "deplo" ? "deplo-teams" : "panel";
    if (pick !== "deplo-move" && pick !== current) {
      resetToStart();
      setForcedKind(pick === "deplo-teams" ? "deplo" : null);
    }
    setStep("connect");
  }

  const goToReview = React.useCallback(() => setStep("review"), [setStep]);

  function acknowledgeReport() {
    void closeReport();
    setStep(stepAfterReport(showPeople, isTakeover));
  }

  const resumed =
    feed != null && !running && failure === null && step !== "done";
  const takenOver = resumed;

  const showing = reviewShows({
    running,
    runId: adoptedId ?? runId,
    failure,
    report: report != null,
    plan: plan != null,
  });
  const moving = step === "review" && showing === "moving";

  const cuttingOver =
    step === "takeover" &&
    takeover != null &&
    takeover.state !== "pending" &&
    takeover.state !== "failed";
  const pose: MigrationState =
    running || takenOver || cuttingOver
      ? "moving"
      : step === "done" || step === "takeover"
        ? "done"
        : step === "review"
          ? "review"
          : step === "install"
            ? "install"
            : "connect";

  const inFlight = starting || running || takenOver || awaitingRun;

  const reach = React.useCallback(
    (s: StepId) =>
      stepReachable(s, {
        path,
        movePreview: moveIn.preview != null,
        mode,
        isTakeover,
        plan: plan != null,
        machinesReady,
        runId: adoptedId ?? runId,
        reportDone: report != null || startOnTakeover,
        showPeople,
        teamsLeft,
        inFlight,
        takeoverDone: takeover?.state === "removed",
      }),
    [
      path,
      moveIn.preview,
      mode,
      isTakeover,
      plan,
      machinesReady,
      adoptedId,
      runId,
      report,
      startOnTakeover,
      showPeople,
      teamsLeft,
      inFlight,
      takeover?.state,
    ],
  );
  // A reload forgets the source picked on the first screen, so Connect starts over from it.
  settle(
    STEPS.map((x) => x.id),
    (s) => (s === "connect" && !isTakeover ? false : reach(s)),
  );

  const guarded =
    step !== "done" &&
    report == null &&
    !takenOver &&
    !awaitingRun &&
    (plan != null || url.trim() !== "" || apiKey.trim() !== "");

  const abandonRef = React.useRef(false);
  React.useEffect(() => {
    abandonRef.current = guarded && plan != null && !starting && !running;
  });
  React.useEffect(() => {
    const abandon = () => {
      if (!abandonRef.current) return;
      abandonRef.current = false;
      void fetch("/api/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TEAM_HEADER]: sourcesTeam.current,
        },
        body: JSON.stringify({ query: ABANDON }),
        credentials: "same-origin",
        keepalive: true,
      }).catch(() => {});
    };
    const onPageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) abandon();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      abandon();
    };
  }, []);

  return (
    <>
      <UnsavedChangesGuard
        when={guarded}
        title={starting ? "The migration is starting" : "Leave the migration?"}
        description={
          starting
            ? "Nothing is written down until it has started. Leaving now can lose what you chose."
            : "Deplo takes its server agent back off the machines it installed one on if you do not come back within ten minutes."
        }
        confirmLabel="Leave anyway"
        cancelLabel="Stay on this page"
      />

      {step === "done" ? (
        <DoneStep
          kind={kind}
          panelUrl={takeover?.finalUrl ?? null}
          report={isTakeover ? null : teamReports.length > 0 ? totals : report}
          teams={teamReports.length > 1 ? teamReports : null}
          uncovered={uncovered}
          onAddTeam={() => setStep("connect")}
          isInstanceAdmin={isInstanceAdmin}
          sourcesTeamId={lastSourcesTeam}
          onShowLog={consoleRuns.length > 0 ? () => setLogOpen(true) : null}
          onAgain={
            isTakeover
              ? null
              : () => {
                  void closeReport().then(() => {
                    forgetQueue();
                    resetToStart();
                    setSourceView("sources");
                    setStep("source");
                  });
                }
          }
          onFinish={() => {
            if (takeover) return window.location.assign(takeover.finalUrl);
            void closeReport().then(() => router.push("/"));
          }}
        />
      ) : (
        <div className="mx-auto flex w-full flex-col items-center gap-8 pt-8">
          {step === "takeover" &&
          (takeover?.state === "pending" || takeover?.state === "failed") ? (
            <LeftoverDiskGraphic grid className="w-full max-w-xl" />
          ) : (
            <MigrationGraphic
              state={pose}
              kind={graphicSource({
                step,
                view: sourceView,
                path,
                kind,
                resumed: takenOver,
              })}
              grid
              className={cn(
                "h-auto w-full",
                isTakeover ? "max-w-xl" : "max-w-md",
              )}
            />
          )}

          <div
            className={cn(
              "w-full min-w-0",
              step === "people" ? "max-w-3xl" : "max-w-xl",
            )}
          >
            <AnimatedHeight scroll={false} className="space-y-6">
              {step !== "choose" && step !== "source" && !cuttingOver && (
                <div className="flex justify-center">
                  <WizardStepper
                    steps={STEPS}
                    compact
                    current={takenOver ? "review" : step}
                    reachable={reach}
                    onSelect={(s) => {
                      if (!reach(s)) return;
                      setStep(s);
                    }}
                  />
                </div>
              )}

              {mode !== "clean" && preflight}

              <div>
                {!takenOver && step === "source" && move && (
                  <SourceStep
                    move={move}
                    view={sourceView}
                    onViewChange={setSourceView}
                    onPick={pickSource}
                  />
                )}

                {path === "move" && step === "connect" && (
                  <MoveConnectStep
                    move={moveIn}
                    onBack={() => setStep("source")}
                    onConnected={() => setStep("review")}
                  />
                )}

                {path === "move" && step === "review" && (
                  <MoveReviewStep
                    move={moveIn}
                    onBack={() => setStep("connect")}
                  />
                )}

                {!takenOver && step === "choose" && (
                  <ChooseStep
                    kind={kind}
                    onPick={(m) => {
                      setMode(m);
                      setStep(m === "clean" ? "takeover" : "connect");
                    }}
                  />
                )}

                {resumed && (
                  <MovingPanel
                    isTakeover={isTakeover}
                    kind={kind}
                    team={movingTeam}
                    progress={
                      feed
                        ? {
                            done: feed.doneSteps,
                            total: feed.totalSteps,
                            current: feed.stepLabel ?? lastStep(feed.lastPath),
                          }
                        : NO_PROGRESS
                    }
                    startedAt={feed ? Date.parse(feed.startedAt) : null}
                    heartbeatAt={feed?.heartbeatAt ?? null}
                    failure={failure}
                    running={resumed}
                    undoing={undoing}
                    onShowLog={() => setLogOpen(true)}
                    onStop={() => void stopRun(feed?.id ?? "")}
                    onBack={resetToStart}
                  />
                )}

                {!takenOver && path === "import" && step === "connect" && (
                  <ConnectStep
                    url={url}
                    setUrl={setUrl}
                    apiKey={apiKey}
                    setApiKey={setApiKey}
                    sameMachineHost={sameMachineHost}
                    takeover={prefill != null}
                    scanning={scanning}
                    kind={kind}
                    forcedKind={forcedKind}
                    setForcedKind={setForcedKind}
                    scanError={scanError}
                    queue={queue}
                    targetTeams={targetTeams}
                    adding={adding}
                    onAdd={() => void identifyAndAdd()}
                    onRetarget={(i, target) => retargetAt(i, target)}
                    onSetImage={(i, image) => setTeamImage(i, image)}
                    onRemove={(i) =>
                      updateQueue(queueRef.current.filter((_, j) => j !== i))
                    }
                    onSubmit={submitConnect}
                    onBack={
                      reach("choose")
                        ? () => setStep("choose")
                        : reach("source")
                          ? () => setStep("source")
                          : undefined
                    }
                  />
                )}

                {!takenOver && step === "install" && plan && (
                  <InstallStep
                    kind={kind}
                    sourceUrl={plan.sourceUrl}
                    machines={plan.servers}
                    canAddServers={isInstanceAdmin}
                    pending={pendingMachines}
                    setPending={setPendingMachines}
                    attempted={attemptedMachines}
                    onResolved={machineResolved}
                    onDone={goToReview}
                    onBack={() => setStep("connect")}
                  />
                )}

                {!takenOver &&
                  isTakeover &&
                  step === "review" &&
                  showing === "report" &&
                  report && (
                    <ReportCard
                      report={teamReports.length > 0 ? totals : report}
                      teams={teamReports.length > 1 ? teamReports : null}
                      uncovered={uncovered}
                      onAddTeam={() => setStep("connect")}
                      onShowLog={() => setLogOpen(true)}
                      onContinue={acknowledgeReport}
                      isInstanceAdmin={isInstanceAdmin}
                      sourcesTeamId={lastSourcesTeam}
                    />
                  )}

                {!takenOver &&
                  path === "import" &&
                  step === "review" &&
                  showing !== "report" &&
                  (moving ? (
                    <MovingPanel
                      isTakeover={isTakeover}
                      kind={kind}
                      team={movingTeam}
                      progress={NO_PROGRESS}
                      startedAt={null}
                      heartbeatAt={
                        awaitingRun ? null : new Date().toISOString()
                      }
                      failure={failure}
                      running={running || awaitingRun}
                      undoing={false}
                      onShowLog={() => setLogOpen(true)}
                      onStop={runId ? () => void stopRun(runId) : undefined}
                      onBack={() => setFailure(null)}
                    />
                  ) : showing === "plan" && reviewGroups.length > 0 ? (
                    <ReviewStep
                      kind={kind}
                      groups={reviewGroups}
                      chosen={chosen}
                      setChosen={setChosen}
                      placements={placements}
                      setPlacements={setPlacements}
                      canExposePorts={canExposePorts}
                      targetTeams={targetTeams}
                      onRetarget={(key, target) =>
                        retargetAt(Number(key), target)
                      }
                      onSetImage={(key, image) =>
                        setTeamImage(Number(key), image)
                      }
                      onBack={() => setStep("install")}
                      starting={starting}
                      onStart={() => void startChain()}
                      liveCopy={liveCopy}
                      setLiveCopy={setLiveCopy}
                    />
                  ) : null)}

                {!takenOver && step === "people" && (
                  <PeopleStep
                    kind={kind}
                    groups={peopleGroups}
                    onContinue={() => setStep(isTakeover ? "takeover" : "done")}
                  />
                )}

                {!takenOver && step === "takeover" && takeover && mode && (
                  <TakeoverStep
                    platformLabel={takeover.platformLabel}
                    mode={mode}
                    state={takeover.state}
                    finishedRunId={adoptedId ?? runId ?? takeover.finishedRunId}
                    finalUrl={takeover.finalUrl}
                    error={takeover.error}
                    dataLoss={takeover.dataLoss}
                  />
                )}
              </div>
            </AnimatedHeight>
          </div>
        </div>
      )}

      <MigrationConsole
        runs={consoleRuns}
        open={logOpen}
        onOpenChange={setLogOpen}
        live={feed != null}
      />
    </>
  );
}

const IDLE_MOVE = {
  source: null,
  activeTargetId: null,
  readiness: { ready: true, reason: null },
  openOutbound: false,
};

// The landing every visit without a run in flight opens on.
export function MigrationWizardSkeleton() {
  return (
    <div className="mx-auto flex w-full flex-col items-center gap-8 pt-8">
      <MigrationGraphic
        state="connect"
        kind={null}
        grid
        className="h-auto w-full max-w-md"
      />
      <div inert className="w-full max-w-xl min-w-0">
        <AnimatedHeight scroll={false} className="space-y-6">
          <div>
            <SourceStep
              move={IDLE_MOVE}
              view="sources"
              onViewChange={() => {}}
              onPick={() => {}}
            />
          </div>
        </AnimatedHeight>
      </div>
    </div>
  );
}
