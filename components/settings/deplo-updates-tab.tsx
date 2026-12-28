"use client";

import * as React from "react";
import {
  CheckCircle2,
  CircleFadingArrowUp,
  History,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { DisabledTip } from "@/components/ui/tooltip";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { CommandLine } from "@/components/shared/code-block";
import { useCooldown, useNow } from "@/components/shared/live-state";
import { usePoll } from "@/components/shared/use-poll";
import { titleClass } from "@/components/shared/page-header";
import { installOneLiner } from "@/lib/install-script";
import { gqlAction } from "@/lib/graphql-client";
import { useSearchParams } from "@/lib/nav";
import { Changelog, ChangelogSkeleton, type Release } from "./deplo-changelog";
import { FleetBehind, useFleetAgents, type FleetSummary } from "./fleet-agents";
import { UpdateLogDialog } from "./update-log-dialog";
import { UpdateDeploConfirm } from "./update-deplo-confirm";
import {
  useRunningUpdate,
  type RunningUpdate,
} from "@/components/layout/update-state";
import { Progress } from "@/components/ui/progress";
import { UpdateGraphic } from "@/components/settings/update-graphic";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";
import { DocsLink } from "@/components/ui/docs-link";
import { useFormats } from "@/lib/i18n/format";
import {
  checkDue,
  GLOBE_REST,
  heroState,
  type GlobeState,
  PRODUCT,
  type HeroTone,
  type RefusedUpdate,
  type UpdateInfo,
  updateProgress,
} from "./deplo-updates-state";
import { Spinner } from "@/components/ui/spinner";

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
        timezone
      }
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

type UpdatesData = {
  updateInfo: UpdateInfo | null;
  deploChangelog: { error?: string | null; releases: Release[] } | null;
};

export function DeploUpdatesTab({
  active,
  version,
  fleet: seed,
  developerMode,
  onChangePrefs,
}: {
  active: boolean;
  version: string;
  fleet: FleetSummary;
  developerMode: DeveloperMode;
  onChangePrefs: () => void;
}) {
  const t = useTranslations("platform.updates");
  const th = useTranslations("platform.updates.hero");
  const tp = useTranslations("platform.prefs");
  const { fleet, refresh: refreshFleet } = useFleetAgents(seed);
  const [info, setInfo] = React.useState<UpdateInfo | null>(null);
  const [releases, setReleases] = React.useState<Release[] | null>(null);
  const [listError, setListError] = React.useState<string | null>(null);
  const [checking, setChecking] = React.useState(false);
  const { running: updating } = useRunningUpdate();
  // Developer mode's commit, when Update installs it instead of a release.
  const devTarget = info?.dev && !info.dev.blocked ? info.dev : null;
  const stalled = updating?.stalled ?? false;
  // Someone else's update: this page only waits for it.
  const waitOnly = updating !== null && !stalled && !updating.mine;
  const [manual, setManual] = React.useState<string | null>(null);
  const params = useSearchParams();
  const showLog = params.get("view") === "log";
  const pushedLog = React.useRef(false);
  // Kept in the address so Back closes it and an alert's link opens it.
  const openLog = (open: boolean) => {
    if (!open && pushedLog.current) {
      pushedLog.current = false;
      window.history.back();
      return;
    }
    const next = new URLSearchParams(window.location.search);
    next.set("tab", "updates");
    if (open) next.set("view", "log");
    else next.delete("view");
    pushedLog.current = open;
    window.history[open ? "pushState" : "replaceState"](null, "", `?${next}`);
  };

  const load = React.useCallback(async () => {
    const res = await gqlAction<UpdatesData, UpdatesData>(UPDATES_QUERY);
    if (!res.ok) {
      setListError(res.error);
      setReleases((last) => last ?? []);
      return null;
    }
    setInfo(res.data?.updateInfo ?? null);
    setReleases(res.data?.deploChangelog?.releases ?? []);
    setListError(res.data?.deploChangelog?.error ?? null);
    return res.data?.updateInfo ?? null;
  }, []);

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
        setInfo((i) => (i ? { ...i, error: res.error } : i));
        return;
      }
      await load();
    } finally {
      setChecking(false);
    }
  }, [load]);

  // Each visit reads what is on offer now, then checks by itself once Check now is out of its cooldown.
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

  const checkNow = (
    <CheckNowButton
      checking={checking}
      retryAt={info?.retryAt ?? null}
      onClick={check}
    />
  );

  if (releases === null) return <UpdatesSkeleton />;

  const hero = heroState(th, {
    info,
    version,
    updating,
    stalled,
    manual,
    fleet,
    error: listError,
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

  return (
    <UpdatesLayout globe={hero.globe}>
      <Card>
        {updating && !stalled ? (
          <UpdateUnderWay
            run={updating}
            title={hero.title}
            icon={HERO_ICON[hero.tone]}
            line={hero.line}
          />
        ) : (
          <CardContent className={STATUS_ROW}>
            <div className="min-w-0 flex-1">
              <h2 className={STATUS_TITLE}>
                {HERO_ICON[hero.tone]}
                <span className="min-w-0">
                  {hero.title}
                  {hero.tone === "new" && (
                    <InfoTip
                      className="ms-1.5 align-middle"
                      content={t("safeInfo", { product: PRODUCT })}
                      docs="upgrade.overview"
                    />
                  )}
                </span>
              </h2>
              <p
                className="mt-1 max-w-md text-sm text-balance text-muted-foreground"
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
              {info?.checkedAt && !updating && (
                <LastChecked at={info.checkedAt} />
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {info && (
                <UpdateDeploConfirm
                  offer={info}
                  fleetTotal={fleet.total}
                  trigger={
                    <Button size="sm">
                      <CircleFadingArrowUp className="size-4" />
                      {t("update")}
                    </Button>
                  }
                  onDone={(res) => setManual(res.ok ? null : res.error)}
                />
              )}
              {checkNow}
            </div>
          </CardContent>
        )}
        {extras && !waitOnly && (
          <div className="space-y-3 border-t border-border p-5">
            {readFirst && <ReadFirstNotice {...readFirst} />}
            {refused && <RefusedUpdateNotice refused={refused} />}
            {manualCommand && <ManualUpdate />}
            <FleetBehind fleet={fleet} onSettled={refreshFleet} />
          </div>
        )}
        {info && (!updating || stalled) && (
          <PrefsLine onChange={onChangePrefs}>
            {info.automatic?.enabled && !info.automatic.blockedBy
              ? t("autoOn")
              : t("autoOff")}
            {" · "}
            {t("channelLine", {
              channel: tp(
                `channelName.${
                  developerMode.enabled
                    ? "developer"
                    : info.canary
                      ? "canary"
                      : "stable"
                }`,
              ),
            })}
          </PrefsLine>
        )}
      </Card>

      <section className="space-y-3">
        <ChangelogHeading onLog={() => openLog(true)} />
        <Changelog releases={releases} error={listError} />
      </section>
      <UpdateLogDialog
        open={showLog}
        onOpenChange={openLog}
        timezone={info?.automatic?.timezone ?? null}
      />
    </UpdatesLayout>
  );
}

const STEP_SECONDS = 10;

// The same card while Deplo updates itself: how far it is, what it is doing and how long is left.
function UpdateUnderWay({
  run,
  title,
  icon,
  line,
}: {
  run: RunningUpdate;
  title: string;
  icon: React.ReactNode;
  line: string;
}) {
  const t = useTranslations("platform.updates");
  const format = useFormatter();
  const { percent, secondsLeft } = updateProgress(run, useNow());
  // Counted down in tens: a guess to the second would only jump about.
  const left = Math.ceil(secondsLeft / STEP_SECONDS) * STEP_SECONDS;
  return (
    <CardContent className="p-5">
      <div className="flex items-center justify-between gap-4">
        <h2 className={STATUS_TITLE}>
          {icon}
          <span className="min-w-0">{title}</span>
        </h2>
        <span className="text-2xl font-semibold tracking-tight tabular-nums">
          {format.number(percent / 100, { style: "percent" })}
        </span>
      </div>
      <Progress value={percent} working aria-label={title} className="mt-5" />
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <p className="max-w-md text-balance" aria-live="polite">
          {line}
        </p>
        <p className="tabular-nums">
          {left > 60
            ? t("minutesLeft", { count: Math.round(left / 60) })
            : t("secondsLeft", { count: left })}
        </p>
      </div>
    </CardContent>
  );
}

// The preferences live on General: here they are one line.
function PrefsLine({
  onChange,
  children,
}: {
  onChange?: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("common");
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3">
      <p className="min-w-0 text-sm text-muted-foreground">{children}</p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onChange}
        disabled={!onChange}
      >
        {t("change")}
      </Button>
    </div>
  );
}

// GitHub answers Deplo a limited number of times an hour: a check is a minute apart, or waits for its reset.
function CheckNowButton({
  checking,
  retryAt,
  onClick,
}: {
  checking: boolean;
  retryAt: string | null;
  onClick: () => void;
}) {
  const t = useTranslations("platform.updates");
  const wait = useCooldown(retryAt);
  return (
    <DisabledTip content={!checking && wait && t("tryAgainIn", { time: wait })}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onClick}
        disabled={checking || wait !== null}
      >
        <Spinner icon={RefreshCw} spinning={checking} className="size-4" />
        {checking ? t("checking") : t("checkNow")}
      </Button>
    </DisabledTip>
  );
}

function LastChecked({ at }: { at: string }) {
  const t = useTranslations("platform.updates");
  const f = useFormats();
  const now = useNow();
  return (
    <p className="mt-0.5 text-xs text-muted-foreground">
      {now - Date.parse(at) < 60_000
        ? t("checkedJustNow")
        : t("checkedAgo", { ago: f.timeAgo(at) })}
    </p>
  );
}

// Without onLog it is the loading state's copy: the same row, the button not yet live.
function ChangelogHeading({ onLog }: { onLog?: () => void }) {
  const t = useTranslations("platform.updates");
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className={titleClass.section}>{t("whatChanged")}</h2>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onLog}
        disabled={!onLog}
      >
        <History className="size-4" />
        {t("updateLog")}
      </Button>
    </div>
  );
}

// The illustration follows the page down on wide screens, beside the status and the changelog.
function UpdatesLayout({
  globe = GLOBE_REST,
  children,
}: {
  globe?: GlobeState;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_clamp(24rem,30vw,36rem)] xl:gap-12">
      <div className="relative order-first flex justify-center xl:sticky xl:top-24 xl:order-last xl:self-start">
        <UpdateGraphic
          {...globe}
          className="h-auto w-[calc(100%+1.25rem)] max-w-95 sm:w-56 xl:w-116.75 xl:max-w-none xl:-translate-x-4.5 xl:translate-y-1.75 2xl:w-133.5 2xl:-translate-x-3 2xl:translate-y-1.5 3xl:w-158.75 3xl:translate-0"
        />
      </div>
      <div className="relative z-10 min-w-0 space-y-6">{children}</div>
    </div>
  );
}

const WAITING_POLL_MS = 15_000;

const STATUS_ROW =
  "flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between";
const STATUS_TITLE =
  "flex items-center gap-2.5 text-2xl font-semibold tracking-tight";

const HERO_ICON: Record<HeroTone, React.ReactNode> = {
  ok: <CheckCircle2 className="size-6 shrink-0 text-success" />,
  new: <CircleFadingArrowUp className="size-6 shrink-0 text-info" />,
  busy: <Spinner className="size-6 shrink-0 text-muted-foreground" />,
  warn: <TriangleAlert className="size-6 shrink-0 text-warning" />,
};

export function UpdatesSkeleton() {
  const t = useTranslations("platform.updates");
  const th = useTranslations("platform.updates.hero");
  const tp = useTranslations("platform.prefs");
  return (
    <UpdatesLayout>
      <Card>
        <CardContent className={STATUS_ROW}>
          <div className="min-w-0 flex-1">
            <h2 className={STATUS_TITLE}>
              <Skeleton className="size-6 shrink-0 rounded-full" />
              <span className="min-w-0">
                <Bone>{th("upToDate", { product: PRODUCT })}</Bone>
              </span>
            </h2>
            <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
              <Bone>{th("youreOn", { version: "v0.0.0" })}</Bone>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <Bone>{t("checkedJustNow")}</Bone>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled>
              <RefreshCw className="size-4" />
              {t("checkNow")}
            </Button>
          </div>
        </CardContent>
        <PrefsLine>
          <Bone>
            {t("autoOn")}
            {" · "}
            {t("channelLine", { channel: tp("channelName.stable") })}
          </Bone>
        </PrefsLine>
      </Card>

      <section className="space-y-3">
        <ChangelogHeading />
        <ChangelogSkeleton />
      </section>
    </UpdatesLayout>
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
