"use client";

import * as React from "react";
import {
  CheckCircle2,
  CircleFadingArrowUp,
  History,
  Loader2,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { DisabledTip } from "@/components/ui/tooltip";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { CommandLine } from "@/components/shared/code-block";
import {
  tryAgainIn,
  useCooldown,
  useNow,
} from "@/components/shared/live-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { titleClass } from "@/components/shared/page-header";
import { installOneLiner } from "@/lib/install-script";
import { timeAgo } from "@/lib/utils";
import { gqlAction } from "@/lib/graphql-client";
import { useSearchParams } from "@/lib/nav";
import { shownVersion } from "./deplo-about-dialog";
import { DEPLO_COMMIT } from "@/lib/version";
import { Changelog, ChangelogSkeleton, type Release } from "./deplo-changelog";
import { FleetBehind, useFleetAgents, type FleetSummary } from "./fleet-agents";
import { UpdateLogDialog } from "./update-log-dialog";
import {
  useRunningUpdate,
  type RunningUpdate,
} from "@/components/layout/update-state";
import { UpdateGraphic } from "@/components/settings/update-graphic";
import type { AutoUpdateStatus } from "@/components/settings/auto-update-row";
import { CHANNEL_NAME } from "./update-prefs";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";
import { DocsLink } from "@/components/ui/docs-link";
import type { DocsTopic } from "@/lib/docs";

export type { FleetSummary };

type UpdateInfo = {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  next: string | null;
  nextIsStop: boolean;
  stop: UpdateStop | null;
  manualUpdate?: string | null;
  automatic?: Pick<
    AutoUpdateStatus,
    "enabled" | "blockedBy" | "timezone"
  > | null;
  publishedAt: string | null;
  checkedAt?: string | null;
  retryAt?: string | null;
  canary: boolean;
  error?: string | null;
  strandedServers?: { id: string; name: string; version: string | null }[];
  lastRefusedUpdate?: RefusedUpdate | null;
  dev?: DevUpdate | null;
  devBranch?: string | null;
  devNewest?: string | null;
};

type DevUpdate = {
  sha: string;
  title: string;
  blocked: string | null;
};

type UpdateStop = {
  version: string;
  reason: string;
  waiting: boolean;
};

type RefusedUpdate = {
  version: string | null;
  reason: string;
  at: string | null;
};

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
      lastRefusedUpdate {
        version
        reason
        at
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
  const { fleet, refresh: refreshFleet } = useFleetAgents(seed);
  const [info, setInfo] = React.useState<UpdateInfo | null>(null);
  const [releases, setReleases] = React.useState<Release[] | null>(null);
  const [listError, setListError] = React.useState<string | null>(null);
  const [checking, setChecking] = React.useState(false);
  const { running: updating, refresh: refreshRunning } = useRunningUpdate();
  // Developer mode's commit, when Update installs it instead of a release.
  const devTarget = info?.dev && !info.dev.blocked ? info.dev : null;
  const target = devTarget
    ? `commit ${devTarget.sha.slice(0, 7)}`
    : (info?.next ?? null);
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
      setReleases([]);
      return null;
    }
    setInfo(res.data?.updateInfo ?? null);
    setReleases(res.data?.deploChangelog?.releases ?? []);
    setListError(res.data?.deploChangelog?.error ?? null);
    return res.data?.updateInfo ?? null;
  }, []);

  // On the stop, the newer release is offered by itself as soon as its conditions hold.
  const waiting = Boolean(info?.stop?.waiting);
  React.useEffect(() => {
    if (!active || !waiting || updating) return;
    const timer = setInterval(() => void load(), WAITING_POLL_MS);
    return () => clearInterval(timer);
  }, [active, waiting, updating, load]);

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

  async function startUpdate() {
    setManual(null);
    const commit = devTarget?.sha;
    const res = await gqlAction<
      { updateDeplo: { version: string; logPath: string } },
      { version: string; logPath: string }
    >(
      /* GraphQL */ `
        mutation UpdateDeplo($commit: String) {
          updateDeplo(commit: $commit) {
            version
            logPath
          }
        }
      `,
      { commit: commit ?? null },
      (d) => d.updateDeplo,
    );
    if (!res.ok) setManual(res.error);
    // Also when refused: another admin's update may be the reason.
    await refreshRunning();
    return res;
  }

  const checkNow = (
    <CheckNowButton
      checking={checking}
      retryAt={info?.retryAt ?? null}
      onClick={check}
    />
  );

  if (releases === null) return <UpdatesSkeleton />;

  const hero = heroState({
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
  const extras =
    (manual && !updating) ||
    refused !== null ||
    readFirst !== null ||
    fleet.behind.length > 0 ||
    fleet.pausedBy !== null;

  return (
    <UpdatesLayout>
      <Card>
        <CardContent className={STATUS_ROW}>
          <div className="min-w-0 flex-1">
            <h2 className={STATUS_TITLE}>
              {HERO_ICON[hero.tone]}
              <span className="min-w-0">
                {hero.title}
                {hero.tone === "new" && (
                  <InfoTip
                    className="ml-1.5 align-middle"
                    content="Deplo saves a copy of its database first, keeps every setting, and puts the old version back if the new one fails."
                    docs="upgrade.overview"
                  />
                )}
              </span>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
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
          {(!updating || stalled) && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {info?.updateAvailable && target && (
                <ConfirmAction
                  variant="default"
                  title={
                    fleet.total > 0
                      ? `Update Deplo to ${target}, then its ${fleet.total} server${fleet.total === 1 ? "" : "s"}?`
                      : `Update Deplo to ${target}?`
                  }
                  description={
                    devTarget ? (
                      <>
                        The machine Deplo runs on{" "}
                        <strong>builds the commit</strong>, then restarts the
                        panel. It takes several minutes.
                      </>
                    ) : (
                      <>
                        The machine Deplo runs on pulls the new version and
                        restarts the panel. It takes about a{" "}
                        <strong>minute</strong>.
                      </>
                    )
                  }
                  consequence="The dashboard is unreachable while it restarts. Deployed apps, sites and databases keep running."
                  extra={
                    <StrandedServers servers={info.strandedServers ?? []} />
                  }
                  confirmLabel="Update"
                  trigger={
                    <Button size="sm">
                      <CircleFadingArrowUp className="size-4" />
                      Update
                    </Button>
                  }
                  onConfirm={startUpdate}
                />
              )}
              {checkNow}
            </div>
          )}
        </CardContent>
        {extras && !waitOnly && (
          <div className="space-y-3 border-t border-border p-5">
            {readFirst && <ReadFirstNotice {...readFirst} />}
            {refused && <RefusedUpdateNotice refused={refused} />}
            {manual && !updating && <ManualUpdate />}
            <FleetBehind fleet={fleet} onSettled={refreshFleet} />
          </div>
        )}
        {info && (!updating || stalled) && (
          <PrefsLine onChange={onChangePrefs}>
            {info.automatic?.enabled && !info.automatic.blockedBy
              ? "Automatic updates on"
              : "Automatic updates off"}
            {" · "}
            {
              CHANNEL_NAME[
                developerMode.enabled
                  ? "developer"
                  : info.canary
                    ? "canary"
                    : "stable"
              ]
            }{" "}
            channel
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

// The preferences live on General: here they are one line.
function PrefsLine({
  onChange,
  children,
}: {
  onChange?: () => void;
  children: React.ReactNode;
}) {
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
        Change
      </Button>
    </div>
  );
}

export const checkDue = (info: UpdateInfo | null, now = Date.now()) =>
  info !== null && !(Date.parse(info.retryAt ?? "") > now);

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
  const wait = useCooldown(retryAt);
  return (
    <DisabledTip content={!checking && wait && tryAgainIn(wait)}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onClick}
        disabled={checking || wait !== null}
      >
        <RefreshCw className={checking ? "size-4 animate-spin" : "size-4"} />
        {checking ? "Checking" : "Check now"}
      </Button>
    </DisabledTip>
  );
}

function LastChecked({ at }: { at: string }) {
  const now = useNow();
  return (
    <p className="mt-0.5 text-xs text-muted-foreground">
      {now - Date.parse(at) < 60_000
        ? "Checked just now"
        : `Checked ${timeAgo(at)}`}
    </p>
  );
}

// Without onLog it is the loading state's copy: the same row, the button not yet live.
function ChangelogHeading({ onLog }: { onLog?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className={titleClass.section}>What changed</h2>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onLog}
        disabled={!onLog}
      >
        <History className="size-4" />
        Update log
      </Button>
    </div>
  );
}

// The illustration follows the page down on wide screens, beside the status and the changelog.
function UpdatesLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_clamp(24rem,30vw,36rem)] xl:gap-12">
      <div className="relative order-first flex justify-center xl:sticky xl:top-24 xl:order-last xl:self-start">
        <UpdateGraphic grid className="w-48 xl:w-[72%]" />
      </div>
      <div className="min-w-0 space-y-6">{children}</div>
    </div>
  );
}

const WAITING_POLL_MS = 15_000;

const STATUS_ROW =
  "flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between";
const STATUS_TITLE =
  "flex items-center gap-2.5 text-2xl font-semibold tracking-tight";

type HeroTone = "ok" | "new" | "busy" | "warn";

const HERO_ICON: Record<HeroTone, React.ReactNode> = {
  ok: <CheckCircle2 className="size-6 shrink-0 text-success" />,
  new: <CircleFadingArrowUp className="size-6 shrink-0 text-info" />,
  busy: (
    <Loader2 className="size-6 shrink-0 animate-spin text-muted-foreground" />
  ),
  warn: <TriangleAlert className="size-6 shrink-0 text-warning" />,
};

// The panel and the fleet read as one answer: the first thing that needs a look wins.
export function heroState({
  info,
  version,
  updating,
  stalled,
  manual,
  fleet,
  error,
  commit = DEPLO_COMMIT,
}: {
  info: UpdateInfo | null;
  version: string;
  commit?: string;
  updating: RunningUpdate | null;
  stalled: boolean;
  manual: string | null;
  fleet: FleetSummary;
  error: string | null;
}): { tone: HeroTone; title: string; line: string; docs?: DocsTopic } {
  if (updating && stalled)
    return {
      tone: "warn",
      title: "The update did not take",
      docs: "upgrade.recovery",
      line: updating.logPath
        ? `Deplo is still on ${shownVersion(version)}. The machine wrote the run to ${updating.logPath}.`
        : `Deplo is still on ${shownVersion(version)}.`,
    };
  if (updating)
    return {
      tone: "busy",
      title: updating.commit
        ? `Building commit ${updating.commit.slice(0, 7)}`
        : `Updating to v${updating.version}`,
      line: `${updating.mine ? "" : updating.actor ? `${updating.actor} started it. ` : "An automatic update. "}This page reloads itself when Deplo is back.`,
    };
  if (manual)
    return {
      tone: "warn",
      title: "Deplo could not update itself",
      line: manual,
    };
  if (!info || info.error)
    return {
      tone: "warn",
      title: "Couldn't check for updates",
      line: info?.error ?? error ?? "The release history did not load.",
    };
  if (info.dev && !info.dev.blocked)
    return {
      tone: "new",
      title: `Commit ${info.dev.sha.slice(0, 7)} is available`,
      line: info.dev.title,
    };
  if (info.updateAvailable && info.next)
    return {
      tone: "new",
      title: `Deplo ${info.next} is available`,
      line:
        info.nextIsStop && info.stop
          ? info.stop.reason
          : `You're on ${shownVersion(version)}.`,
    };
  if (info.dev?.blocked)
    return {
      tone: "warn",
      title: `Commit ${info.dev.sha.slice(0, 7)} can't be installed yet`,
      line: info.dev.blocked,
    };
  if (info.stop)
    return info.stop.waiting
      ? {
          tone: "busy",
          title: "Getting ready for the next update",
          line: info.stop.reason,
        }
      : {
          tone: "warn",
          title: `Deplo ${info.latest} can't be installed yet`,
          line: info.stop.reason,
        };
  if (fleet.behind.length > 0) {
    const stuck =
      fleet.pausedBy !== null || fleet.behind.some((s) => s.update?.failed);
    const one = fleet.total === 1;
    return {
      tone: stuck ? "warn" : "busy",
      title: stuck ? "A server needs attention" : "Updating your servers",
      line: `${fleet.total - fleet.behind.length} of ${fleet.total} server${one ? " is" : "s are"} on the latest version.`,
    };
  }
  if (!info.canary && version.includes("-"))
    return {
      tone: "ok",
      title: "You're on a canary",
      line: `v${version}. The next stable version shows up here.`,
    };
  return {
    tone: "ok",
    title: "Deplo is up to date",
    line: info.devBranch
      ? devLine(info.devBranch, info.devNewest ?? null, version, commit)
      : `You're on ${shownVersion(version)}.`,
  };
}

// Says what developer mode found on its branch, so "up to date" is not a silent answer.
function devLine(
  branch: string,
  newest: string | null,
  version: string,
  commit: string,
) {
  const you = `You're on ${shownVersion(version)}`;
  if (!newest)
    return `${you}. No commit of ${branch} has passed every check yet.`;
  if (newest === commit)
    return `${you}, the newest commit of ${branch} that passed every check.`;
  return `${you}, newer than every commit of ${branch} that passed every check.`;
}

export function UpdatesSkeleton() {
  return (
    <UpdatesLayout>
      <Card>
        <CardContent className={STATUS_ROW}>
          <div className="min-w-0 flex-1">
            <h2 className={STATUS_TITLE}>
              <Skeleton className="size-6 shrink-0 rounded-full" />
              <span className="min-w-0">
                <Bone>Deplo is up to date</Bone>
              </span>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <Bone>You&apos;re on v0.0.0.</Bone>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <Bone>Checked just now</Bone>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled>
              <RefreshCw className="size-4" />
              Check now
            </Button>
          </div>
        </CardContent>
        <PrefsLine>
          <Bone>Automatic updates on · Stable channel</Bone>
        </PrefsLine>
      </Card>

      <section className="space-y-3">
        <ChangelogHeading />
        <ChangelogSkeleton />
      </section>
    </UpdatesLayout>
  );
}

// Offline servers the new version refuses: they cannot update until they come back.
function StrandedServers({
  servers,
}: {
  servers: NonNullable<UpdateInfo["strandedServers"]>;
}) {
  if (servers.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm">
      {servers.map((s) => (
        <li key={s.id} className="flex items-start gap-1.5">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
          <span>
            <strong>{s.name}</strong> is offline
            {s.version ? ` on server agent v${s.version}` : ""} and will be
            unusable until its server agent updates.
          </span>
        </li>
      ))}
    </ul>
  );
}

// Shown until an update succeeds (ADR-0041).
export function RefusedUpdateNotice({ refused }: { refused: RefusedUpdate }) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-medium">
          {refused.version
            ? `The update to Deplo ${refused.version} did not install`
            : "An update did not install"}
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
  return (
    <div className="flex items-start gap-2 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-medium">Before you update to {version}</p>
        <p className="mt-1 text-muted-foreground">{reason}</p>
      </div>
    </div>
  );
}

function ManualUpdate() {
  return (
    <div className="space-y-1.5">
      <CommandLine command={installOneLiner()} />
      <p className="text-xs text-muted-foreground">
        Run it on the machine that runs Deplo. Your apps keep running.
      </p>
    </div>
  );
}
