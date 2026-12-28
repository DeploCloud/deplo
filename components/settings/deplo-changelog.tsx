"use client";

import * as React from "react";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { EmptyState } from "@/components/shared/empty-state";
import { RemoteMarkdown } from "@/components/shared/remote-markdown";
import {
  parseReleaseNotes,
  type ReleaseNoteGroup,
  type ReleaseNoteItem,
  type ReleaseNoteType,
  type ParsedReleaseNotes,
} from "@/lib/release-notes";
import { cn } from "@/lib/utils";
import {
  NoReleasesArt,
  ReleasesUnreadableArt,
} from "@/components/art/settings";
import type { Formatter } from "@/lib/i18n/format";

const REPO = "https://github.com/DeploCloud/deplo";

export type Release = {
  tag: string;
  name: string;
  url: string;
  publishedAt: string | null;
  body: string;
  prerelease: boolean;
  dev: boolean;
  current: boolean;
  available: boolean;
};

// Several commits land in a day, so a commit carries its time too.
function when(format: Formatter, r: Release): string {
  if (!r.publishedAt) return "";
  return format.dateTime(
    new Date(r.publishedAt),
    r.dev
      ? { dateStyle: "medium", timeStyle: "short" }
      : { dateStyle: "medium" },
  );
}

const SHOWN = 4;

// Only what Update installs sits open, else what is running.
export function openRelease(releases: Release[]): number {
  const i = releases.findIndex((r) => r.available);
  return i >= 0
    ? i
    : Math.max(
        0,
        releases.findIndex((r) => r.current),
      );
}

export function Changelog({
  releases,
  error,
}: {
  releases: Release[];
  error: string | null;
}) {
  const t = useTranslations("platform.changelog");
  const format = useFormatter();
  const [all, setAll] = React.useState(false);

  if (releases.length === 0)
    return (
      <EmptyState
        graphic={error ? <ReleasesUnreadableArt /> : <NoReleasesArt />}
        title={error ? t("unreadable") : t("empty")}
        description={error ?? t("emptyBody", { product: "Deplo" })}
        docs="upgrade.releases"
      />
    );

  const open = openRelease(releases);
  const shown = all ? releases : releases.slice(0, Math.max(SHOWN, open + 1));
  return (
    <>
      {error && (
        <p className="text-sm text-muted-foreground">
          {t("saved", { error, product: "Deplo" })}
        </p>
      )}
      <Accordion
        type="multiple"
        defaultValue={[releases[open].tag]}
        className="rounded-xl border border-border px-4 backdrop-blur-lg"
      >
        {shown.map((r) => (
          <AccordionItem key={r.tag} value={r.tag} className="last:border-b-0">
            <AccordionTrigger>
              <span className="flex flex-wrap items-center gap-2 text-left">
                <span className="font-mono text-sm font-medium">{r.tag}</span>
                {r.publishedAt && (
                  <span className="text-xs text-muted-foreground">
                    {when(format, r)}
                  </span>
                )}
                {r.current && <Badge variant="success">{t("installed")}</Badge>}
                {r.available && <Badge variant="info">{t("available")}</Badge>}
                {r.prerelease && <Badge variant="muted">{t("canary")}</Badge>}
                {r.dev && <Badge variant="muted">{t("dev")}</Badge>}
              </span>
            </AccordionTrigger>
            <AccordionContent>
              <ReleaseBody release={r} />
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
      {shown.length < releases.length && (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
            <ChevronDown className="size-4" />
            {t("older")}
          </Button>
        </div>
      )}
    </>
  );
}

function ReleaseBody({ release }: { release: Release }) {
  const t = useTranslations("platform.changelog");
  const notes = React.useMemo(
    () => (release.dev ? null : parseReleaseNotes(release.body)),
    [release.dev, release.body],
  );
  return (
    <>
      {release.dev ? (
        <div className="space-y-2 text-sm">
          <p>{release.name}</p>
          {release.body && (
            <p className="whitespace-pre-line text-muted-foreground">
              {release.body}
            </p>
          )}
        </div>
      ) : notes ? (
        <Clamp>
          <ReleaseNotes notes={notes} />
        </Clamp>
      ) : release.body ? (
        <Clamp>
          <RemoteMarkdown source={release.body} />
        </Clamp>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noNotes")}</p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
        <a
          href={release.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground underline underline-offset-4"
        >
          {t("openOnGithub")}
        </a>
        {notes && notes.contributors.length > 0 && (
          <p className="text-muted-foreground">
            {t("contributors")}{" "}
            {notes.contributors.map((login, i) => (
              <React.Fragment key={login}>
                {i > 0 && ", "}
                <GithubUser login={login} />
              </React.Fragment>
            ))}
          </p>
        )}
      </div>
    </>
  );
}

const TONE: Record<ReleaseNoteType, { dot: string; rail: string }> = {
  feat: { dot: "bg-success", rail: "border-success" },
  ui: { dot: "bg-info", rail: "border-info" },
  fix: { dot: "bg-warning", rail: "border-warning" },
  perf: { dot: "bg-violet", rail: "border-violet" },
  other: { dot: "bg-muted-foreground", rail: "border-border" },
};

function ReleaseNotes({ notes }: { notes: ParsedReleaseNotes }) {
  return (
    <div className="space-y-5 text-sm">
      {notes.note && (
        <div className="flex items-start gap-2.5 border-l-2 border-warning bg-warning-wash px-4 py-3">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <RemoteMarkdown source={notes.note} />
        </div>
      )}
      {notes.groups.map((group) => (
        <NoteGroup key={`${group.type}-${group.label}`} group={group} />
      ))}
    </div>
  );
}

function NoteGroup({ group }: { group: ReleaseNoteGroup }) {
  const tone = TONE[group.type];
  return (
    <section>
      <h4 className="flex items-center gap-2 pb-2 font-medium">
        <span aria-hidden className={cn("size-2 shrink-0", tone.dot)} />
        {group.label}
        <span className="text-muted-foreground">{group.items.length}</span>
      </h4>
      <ul>
        {group.items.map((item, i) => (
          <li
            key={item.sha ?? item.pr ?? i}
            className={cn(
              "flex items-baseline gap-3 border-l-2 py-1.5 pl-3 leading-relaxed",
              tone.rail,
            )}
          >
            <span className="min-w-0 flex-1">
              {item.scope && (
                <span className="mr-2 inline-flex rounded-full border border-border bg-background px-2 align-[1px] text-xs whitespace-nowrap text-muted-foreground">
                  {item.scope}
                </span>
              )}
              <RemoteMarkdown source={item.text} inline />
              {item.user && (
                <span className="ml-2 text-muted-foreground">
                  <GithubUser login={item.user} />
                </span>
              )}
            </span>
            <ItemRef item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// The pull request when there is one, the commit otherwise.
function ItemRef({ item }: { item: ReleaseNoteItem }) {
  const href = item.pr
    ? `${REPO}/pull/${item.pr}`
    : item.sha
      ? `${REPO}/commit/${item.sha}`
      : null;
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="shrink-0 font-mono text-xs text-muted-foreground hover:text-foreground"
    >
      {item.pr ? `#${item.pr}` : item.sha}
    </a>
  );
}

function GithubUser({ login }: { login: string }) {
  return (
    <a
      href={`https://github.com/${login}`}
      target="_blank"
      rel="noopener noreferrer"
      className="hover:text-foreground"
    >
      @{login}
    </a>
  );
}

const NOTES_CLAMP_PX = 320;

function Clamp({ children }: { children: React.ReactNode }) {
  const t = useTranslations("platform.changelog");
  const ref = React.useRef<HTMLDivElement>(null);
  const [long, setLong] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el) setLong(el.scrollHeight > NOTES_CLAMP_PX + 48);
  }, [children]);

  const clamped = long && !expanded;
  return (
    <div>
      <div
        ref={ref}
        className="relative overflow-hidden"
        style={clamped ? { maxHeight: NOTES_CLAMP_PX } : undefined}
      >
        {children}
        {clamped && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-background to-transparent" />
        )}
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 text-sm font-medium text-foreground underline underline-offset-4"
        >
          {expanded ? t("showLess") : t("readMore")}
        </button>
      )}
    </div>
  );
}
