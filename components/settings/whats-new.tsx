"use client";

import type * as React from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { TextLine } from "@/components/ui/skeleton";
import { parseReleaseNotes } from "@/lib/release-notes";
import { openRelease, type Release } from "./deplo-changelog";

export type Highlight = { lead: string; rest: string };

const TILES = 3;

const plain = (md: string) =>
  md
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// "**Lead:** the rest", as the notes of a big release write their highlights.
function highlight(text: string): Highlight {
  const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(text);
  if (!m) return { lead: plain(text), rest: "" };
  const lead = capital(plain(m[1]).replace(/^New in [^,]+, /, ""));
  return lead.endsWith(":")
    ? { lead: `${lead.slice(0, -1)}.`, rest: capital(plain(m[2])) }
    : { lead, rest: plain(m[2]) };
}

function ofRelease(r: Release): Highlight[] {
  if (r.dev)
    return [
      {
        lead: capital(plain(r.name.replace(/^\w+(\([^)]*\))?!?: /, ""))),
        rest: plain(r.body),
      },
    ];
  const items = parseReleaseNotes(r.body)?.groups.flatMap((g) => g.items) ?? [];
  // A candidate's notes carry the whole version: what this one adds comes first.
  const fresh = items.filter((i) => i.text.startsWith("**New in "));
  return (fresh.length > 0 ? fresh : items).map((i) => highlight(i.text));
}

/** The first things to know about what Update installs, else about what is running. */
export function highlights(releases: Release[]): Highlight[] {
  if (releases.length === 0) return [];
  const found: Highlight[] = [];
  for (const r of releases.slice(openRelease(releases))) {
    found.push(...ofRelease(r));
    if (found.length >= TILES) break;
  }
  return found.slice(0, TILES);
}

function Tiles({
  tiles,
  onAll,
}: {
  tiles: React.ReactNode[];
  onAll?: () => void;
}) {
  const t = useTranslations("platform.updates");
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-2xl font-semibold tracking-tight">
          {t("whatsNew")}
        </h2>
        <Button
          type="button"
          variant="outline"
          className="rounded-full"
          onClick={onAll}
          disabled={!onAll}
        >
          {t("seeAll")}
        </Button>
      </div>
      <ul className="grid gap-3.5 md:grid-cols-3">
        {tiles.map((tile, i) => (
          <li
            key={i}
            className="rounded-2xl border border-border bg-card px-6 py-5.5 text-lg leading-snug font-semibold tracking-tight text-pretty"
          >
            {tile}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WhatsNew({
  releases,
  onAll,
}: {
  releases: Release[];
  onAll: () => void;
}) {
  const tiles = highlights(releases);
  if (tiles.length === 0) return null;
  return (
    <Tiles
      onAll={onAll}
      tiles={tiles.map(({ lead, rest }) => (
        <p key={lead} className="line-clamp-5">
          {lead}
          {rest && <span className="text-muted-foreground"> {rest}</span>}
        </p>
      ))}
    />
  );
}

export function WhatsNewSkeleton() {
  return (
    <Tiles
      tiles={["w-4/5", "w-3/5", "w-2/3"].map((last) => (
        <div key={last}>
          <TextLine className="w-full" />
          <TextLine className={last} />
        </div>
      ))}
    />
  );
}
