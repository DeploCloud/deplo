"use client";

import * as React from "react";
import {
  CheckCircle2,
  ChevronRight,
  CircleFadingArrowUp,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { DisabledTip } from "@/components/ui/tooltip";
import { CommandLine } from "@/components/shared/code-block";
import { useCooldown, useNow } from "@/components/shared/live-state";
import { usePoll } from "@/components/shared/use-poll";
import { installOneLiner } from "@/lib/install-script";
import { gqlAction } from "@/lib/graphql-client";
import { useSearchParams } from "@/lib/nav";
import { Changelog, type Release } from "./deplo-changelog";
import { FleetBehind, useFleetAgents, type FleetSummary } from "./fleet-agents";
import { UpdateLogDialog } from "./update-log-dialog";
import { UpdateDeploConfirm } from "./update-deplo-confirm";
import {
  useRunningUpdate,
  type RunningUpdate,
} from "@/components/layout/update-state";
import { Progress } from "@/components/ui/progress";
import { DocsLink } from "@/components/ui/docs-link";
import { useFormats } from "@/lib/i18n/format";
import {
  checkDue,
  heroState,
  PRODUCT,
  type Hero,
  type HeroTone,
  type RefusedUpdate,
  type UpdateInfo,
  updateProgress,
} from "./deplo-updates-state";
import { Spinner } from "@/components/ui/spinner";
import type { UpdateLogEntry } from "@/lib/data/update-log";
import { cn } from "@/lib/utils";
import { DEPLO_VERSION } from "@/lib/version";
import { AutoUpdateRow, AutoUpdateRowPending } from "./auto-update-row";
import { UpdateHero } from "./update-hero";
import { WhatsNew } from "./whats-new";

export type { FleetSummary };

const UPDATES_QUERY = /* GraphQL */ `
  query DeploUpdates {
    updateInfo {
      current
      latest
      updateAvailable
      next
      nextIsStop
      stop {
        version
        reason
        waiting
      }
      manualUpdate
      publishedAt
      checkedAt
      retryAt
      canary
      error
      strandedServers {
        id
        name
        version
      }
      strandedExtensions {
        id
        name
        needs
        version
      }
      lastRefusedUpdate {
        version
        reason
        at
        step
      }
      dev {
        sha
        title
        blocked
      }
      devBranch
      devNewest
      automatic {
        enabled
        blockedBy
        prerelease
        hour
        timezone
        timezoneSource
        installsAt
        nextCheckAt
        heldReason
        postponedUntil
        postponedBy
        postponedTimes
      }
    }
    deploUpdateLog(limit: 20) {
      outcome
      finishedAt
    }
    deploChangelog {
      error
      releases {
        tag
        name
        url
        publishedAt
        body
        prerelease
        dev
        current
        available
      }
    }
  }
`;

export type UpdatesData = {
  updateInfo: UpdateInfo | null;
  deploChangelog: { error?: string | null; releases: Release[] } | null;
  deploUpdateLog: Pick<UpdateLogEntry, "outcome" | "finishedAt">[];
};

// The last answer in this tab: coming back to the page shows it at once.
let remembered: UpdatesData | null = null;

export function DeploUpdatesTab({
  active,
  version,
  fleet: seed,
  saved,
  onOpenGeneral,
}: {
  active: boolean;
  version: string;
  fleet: FleetSummary;
  /** The last answers, however old: shown at once, then read again. */
  saved: UpdatesData | null;
  onOpenGeneral: () => void;
}) {
  const t = useTranslations("platform.updates");
  const th = useTranslations("platform.updates.hero");
  const tabs = useTranslations("platform.tabs");
  const f = useFormats();
  const { fleet, refresh: refreshFleet } = useFleetAgents(seed);
  const [data, setData] = React.useState(saved ?? remembered);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const info = data?.updateInfo ?? null;
  const releases = data
    ? (data.deploChangelog?.releases ?? [])
    : loadError
      ? []
      : null;
  const listError = loadError ?? data?.deploChangelog?.error ?? null;
  const installedAt =
    data?.deploUpdateLog.find((e) => e.outcome === "updated")?.finishedAt ??
    null;
  const [checking, setChecking] = React.useState(false);
  const { running: updating } = useRunningUpdate();
  // Developer mode's commit, when Update installs it instead of a release.
  const devTarget = info?.dev && !info.dev.blocked ? info.dev : null;
  const stalled = updating?.stalled ?? false;
  // Someone else's update: this page only waits for it.
  const waitOnly = updating !== null && !stalled && !updating.mine;
  const [manual, setManual] = React.useState<string | null>(null);
  const params = useSearchParams();
  const view = params.get("view");
  const pushed = React.useRef(false);
  // Kept in the address so Back closes it and an alert's link opens it.
  const show = (next: "log" | "releases" | null) => {
    if (!next && pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    const q = new URLSearchParams(window.location.search);
    q.set("tab", "updates");
    if (next) q.set("view", next);
    else q.delete("view");
    pushed.current = next !== null;
    window.history[next ? "pushState" : "replaceState"](null, "", `?${q}`);
  };

  const load = React.useCallback(async () => {
    const res = await gqlAction<UpdatesData, UpdatesData>(UPDATES_QUERY);
    if (!res.ok || !res.data) {
      setLoadError(res.ok ? th("historyFailed") : res.error);
      return null;
    }
    remembered = res.data;
    setData(res.data);
    setLoadError(null);
    return res.data.updateInfo;
  }, [th]);

  // On the stop, the newer release is offered by itself as soon as its conditions hold.
  const waiting = Boolean(info?.stop?.waiting);
  usePoll(load, WAITING_POLL_MS, {
    enabled: active && waiting && !updating,
    immediate: false,
  });

  const check = React.useCallback(async () => {
    setChecking(true);
    try {
      const res = await gqlAction(/* GraphQL */ `
        mutation CheckForUpdates {
          checkForUpdates {
            current
          }
        }
      `);
      if (!res.ok) {
        setData((d) =>
          d?.updateInfo
            ? { ...d, updateInfo: { ...d.updateInfo, error: res.error } }
            : d,
        );
        return;
      }
      await load();
    } finally {
      setChecking(false);
    }
  }, [load]);

  // Each visit reads what is on offer now, then checks by itself once GitHub's cooldown is over.
  React.useEffect(() => {
    if (!active) return;
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load().then((read) => {
      if (live && checkDue(read)) void check();
    });
    return () => {
      live = false;
    };
  }, [active, load, check]);

  // The run closes when Deplo boots again, on the new version or back on the old one.
  const waited = React.useRef(false);
  React.useEffect(() => {
    if (updating && !stalled) waited.current = true;
    else if (!updating && waited.current) window.location.reload();
  }, [updating, stalled]);

  const hero = heroState(th, {
    info,
    version,
    updating,
    stalled,
    manual,
    fleet,
    error: listError,
    pending: releases === null,
  });

  const refused = info?.lastRefusedUpdate ?? null;
  const readFirst =
    info?.updateAvailable && info.next && info.manualUpdate
      ? { version: info.next, reason: info.manualUpdate }
      : null;
  // curl installs a release, never the commit a failed developer-mode build wanted.
  const manualCommand = manual !== null && !updating && !devTarget;
  const extras =
    manualCommand ||
    refused !== null ||
    readFirst !== null ||
    fleet.behind.length > 0 ||
    fleet.pausedBy !== null;

  const running = updating && !stalled ? updating : null;
  const failed = releases !== null && (!info || Boolean(info.error));
  const devOff = hero.title === th("devOff");
  const offered = Boolean(info?.updateAvailable && (info.next || devTarget));

  return (
    <div className="space-y-6">
      {running ? (
        <UpdateUnderWay run={running} hero={hero} />
      ) : (
        <UpdateHero mark={hero.mark}>
          <HeroText
            hero={hero}
            tip={
              hero.tone === "new" && (
                <InfoTip
                  className="text-foreground/70"
                  content={t("safeInfo", { product: PRODUCT })}
                  docs="upgrade.overview"
                />
              )
            }
          />
          {hero.tone === "ok" && installedAt && (
            <p className="mt-1 text-sm text-foreground/75">
              {t("installedAgo", { ago: f.timeAgo(installedAt) })}
            </p>
          )}
          <div className="mt-auto flex flex-wrap items-center gap-2.5 pt-6">
            {failed && (
              <TryAgainButton
                checking={checking}
                retryAt={info?.retryAt ?? null}
                onClick={check}
              />
            )}
            {devOff && (
              <Button
                variant="outline"
                className={PILL}
                onClick={onOpenGeneral}
              >
                {tabs("general")}
              </Button>
            )}
            {info && offered && (
              <UpdateDeploConfirm
                offer={info}
                fleetTotal={fleet.total}
                trigger={
                  <Button className={PILL}>
                    <CircleFadingArrowUp className="size-4" />
                    {t("updateNow")}
                  </Button>
                }
                onDone={(res) => setManual(res.ok ? null : res.error)}
              />
            )}
            {!offered && !failed && !devOff && (
              <DisabledTip content={hero.label}>
                <Button className={PILL} disabled>
                  <CircleFadingArrowUp className="size-4" />
                  {t("updateNow")}
                </Button>
              </DisabledTip>
            )}
            <Button
              variant="outline"
              className={PILL}
              onClick={() => show("releases")}
              disabled={!releases?.length}
            >
              {t("readNotes")}
            </Button>
          </div>
        </UpdateHero>
      )}

      {extras && !waitOnly && (
        <div className={cn(LIST, "space-y-3 p-5")}>
          {readFirst && <ReadFirstNotice {...readFirst} />}
          {refused && <RefusedUpdateNotice refused={refused} />}
          {manualCommand && <ManualUpdate />}
          <FleetBehind fleet={fleet} onSettled={refreshFleet} />
        </div>
      )}

      <WhatsNew releases={releases} onAll={() => show("releases")} />

      <div className={cn(LIST, "divide-y divide-border px-5")}>
        {/* General has the same switch: one of the two at a time holds the draft. */}
        <div className="py-2.5">
          {active && info?.automatic ? (
            <AutoUpdateRow
              status={info.automatic}
              next={
                devTarget?.sha.slice(0, 7) ??
                (info.updateAvailable ? info.next : null)
              }
              onChanged={async () => void (await load())}
            />
          ) : (
            <AutoUpdateRowPending
              error={null}
              checked={info?.automatic?.enabled ?? true}
            />
          )}
        </div>
        <OpenRow
          label={t("history")}
          value={
            releases?.length
              ? t("versions", { count: releases.length })
              : undefined
          }
          onClick={releases ? () => show("releases") : undefined}
        />
        <OpenRow label={t("updateLog")} onClick={() => show("log")} />
      </div>

      <Dialog
        open={active && releases !== null && view === "releases"}
        onOpenChange={(open) => show(open ? "releases" : null)}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("history")}</DialogTitle>
            <DialogDescription>
              {t("historyDescription", { product: PRODUCT })}
            </DialogDescription>
          </DialogHeader>
          <Changelog releases={releases ?? []} error={listError} />
        </DialogContent>
      </Dialog>
      <UpdateLogDialog
        open={active && view === "log"}
        onOpenChange={(open) => show(open ? "log" : null)}
        timezone={info?.automatic?.timezone ?? null}
      />
    </div>
  );
}

const PILL = "h-11 rounded-full px-5 text-base max-md:text-base";
const LIST = "rounded-2xl border border-border bg-card";

const HERO_ICON: Record<HeroTone, React.ReactNode> = {
  ok: <CheckCircle2 className="size-4.5 shrink-0" />,
  new: null,
  busy: <Spinner className="size-4.5 shrink-0" />,
  warn: <TriangleAlert className="size-4.5 shrink-0" />,
};

function HeroText({ hero, tip }: { hero: Hero; tip?: React.ReactNode }) {
  return (
    <>
      <p className="flex items-center gap-2 text-sm font-medium text-foreground/80">
        {HERO_ICON[hero.tone]}
        {hero.label}
        {tip}
      </p>
      <h2
        className={cn(
          "mt-2.5 font-semibold text-balance",
          !hero.named
            ? "text-3xl tracking-tight @4xl:text-4xl"
            : hero.title.length > 12
              ? "text-4xl tracking-tighter @4xl:text-5xl"
              : "text-5xl tracking-tighter @4xl:text-6xl",
        )}
      >
        {hero.title}
      </h2>
      {hero.line && (
        <p
          className="mt-3 max-w-96 text-base text-balance break-words"
          aria-live="polite"
        >
          {hero.line}
          {hero.docs && (
            <>
              {" "}
              <DocsLink topic={hero.docs} />
            </>
          )}
        </p>
      )}
    </>
  );
}

const STEP_SECONDS = 10;

// The same hero while Deplo updates itself: how far it is, what it is doing and how long is left.
function UpdateUnderWay({ run, hero }: { run: RunningUpdate; hero: Hero }) {
  const t = useTranslations("platform.updates");
  const format = useFormatter();
  const { percent, secondsLeft } = updateProgress(run, useNow());
  // Counted down in tens: a guess to the second would only jump about.
  const left = Math.ceil(secondsLeft / STEP_SECONDS) * STEP_SECONDS;
  return (
    <UpdateHero mark={hero.mark} rise={percent / 100}>
      <HeroText hero={hero} />
      <div className="mt-auto max-w-100 pt-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 text-sm tabular-nums">
          <span className="font-medium">
            {format.number(percent / 100, { style: "percent" })}
          </span>
          <span>
            {left > 60
              ? t("minutesLeft", { count: Math.round(left / 60) })
              : t("secondsLeft", { count: left })}
          </span>
        </div>
        <Progress
          value={percent}
          working
          aria-label={hero.label}
          className="h-1.5 bg-[color-mix(in_srgb,var(--foreground)_18%,transparent)]"
        />
      </div>
    </UpdateHero>
  );
}

function OpenRow({
  label,
  value,
  onClick,
}: {
  label: string;
  value?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className="group flex min-h-14 w-full cursor-pointer items-center justify-between gap-4 text-start text-sm font-medium outline-none focus-visible:underline disabled:cursor-default"
    >
      {label}
      <span className="flex items-center gap-2 font-normal text-muted-foreground transition-colors group-hover:text-foreground">
        {value}
        <ChevronRight className="size-4 rtl:rotate-180" />
      </span>
    </button>
  );
}

// GitHub answers Deplo a limited number of times an hour: a check is a minute apart, or waits for its reset.
function TryAgainButton({
  checking,
  retryAt,
  onClick,
}: {
  checking: boolean;
  retryAt: string | null;
  onClick: () => void;
}) {
  const t = useTranslations("platform.updates");
  const tc = useTranslations("common");
  const wait = useCooldown(retryAt);
  return (
    <DisabledTip content={!checking && wait && t("tryAgainIn", { time: wait })}>
      <Button
        type="button"
        className={PILL}
        onClick={onClick}
        disabled={checking || wait !== null}
      >
        <Spinner icon={RefreshCw} spinning={checking} className="size-4" />
        {checking ? t("checking") : tc("tryAgain")}
      </Button>
    </DisabledTip>
  );
}

const WAITING_POLL_MS = 15_000;

const NO_FLEET: FleetSummary = {
  expected: "",
  minimum: "",
  total: 0,
  behind: [],
  updating: false,
  pausedBy: null,
};

/** The page itself while the server renders it: what this tab last saw, and nothing to click yet. */
export function UpdatesLoading() {
  return (
    <div inert aria-busy>
      <DeploUpdatesTab
        active={false}
        version={DEPLO_VERSION}
        fleet={NO_FLEET}
        saved={null}
        onOpenGeneral={() => {}}
      />
    </div>
  );
}

// Shown until an update succeeds (ADR-0041).
export function RefusedUpdateNotice({ refused }: { refused: RefusedUpdate }) {
  const t = useTranslations("platform.updates");
  return (
    <div className="flex items-start gap-2 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-medium">
          {refused.version
            ? t("refused", { product: PRODUCT, version: refused.version })
            : t("refusedAny")}
        </p>
        <p className="mt-1 text-muted-foreground">{refused.reason}</p>
      </div>
    </div>
  );
}

// A release that declares `manualUpdate` (DeploCloud/internal agents/releasing.md).
function ReadFirstNotice({
  version,
  reason,
}: {
  version: string;
  reason: string;
}) {
  const t = useTranslations("platform.updates");
  return (
    <div className="flex items-start gap-2 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-medium">{t("readFirst", { version })}</p>
        <p className="mt-1 text-muted-foreground">{reason}</p>
      </div>
    </div>
  );
}

function ManualUpdate() {
  const t = useTranslations("platform.updates");
  return (
    <div className="space-y-1.5">
      <CommandLine command={installOneLiner()} />
      <p className="text-xs text-muted-foreground">
        {t("manual", { product: PRODUCT })}
      </p>
    </div>
  );
}
