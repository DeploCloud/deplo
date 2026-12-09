"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { BookOpen, ChevronDown, History, Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandPrimitive,
} from "@/components/ui/command";
import { Skeleton } from "@/components/ui/skeleton";
import type { Entry } from "@/lib/command-palette/entries";
import { docsUrl } from "@/lib/docs";
import { PaletteKbd } from "../palette-kbd";
import { closePalette } from "../palette-open";
import { useRecents } from "../use-recents";
import type { CommandPaletteProps } from "./palette-dialog";
import { EntryRow, HitRow, groupBy } from "./palette-rows";
import type { Hit } from "./search-hits";
import { useEntryMatches } from "./use-entry-matches";
import { useSearchResults } from "./use-search-results";
import { PaletteEmptyArt } from "@/components/art/team";

const DOCS_ROW = "docs:search";

const MORE_PAGES_ROW = "owned:more";

export function PaletteBody({
  userId,
  team,
  teams,
  breadcrumb,
  capabilities,
  isAdmin,
}: CommandPaletteProps) {
  const t = useTranslations("shell");
  const locale = useLocale();
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const { recents, remember } = useRecents(userId, team.id);

  const {
    typing,
    matched,
    ownedMatched,
    hiddenPages,
    otherTeamPages,
    setExpandedPages,
  } = useEntryMatches({
    query,
    teams,
    teamId: team.id,
    breadcrumb,
    capabilities,
    isAdmin,
  });

  const { result, here, elsewhere, loading, failed } = useSearchResults(
    query,
    typing,
    {
      teamId: team.id,
      canManageMembers: capabilities.includes("manage_members"),
      isAdmin,
    },
  );

  // Every href already names its team, so going there is all a switch needs.
  function go(id: string, label: string, href: string) {
    closePalette();
    remember({ id, label, href });
    router.push(href);
  }

  function runEntry(entry: Entry) {
    const from = entry.owner ?? entry.team;
    go(
      entry.id,
      from ? `${from.name} / ${entry.label}` : entry.label,
      entry.href,
    );
  }

  function openHit(hit: Hit) {
    const away = hit.team && hit.team.id !== team.id;
    go(hit.id, away ? `${hit.team!.name} / ${hit.label}` : hit.label, hit.href);
  }

  const showRecents = !query && recents.length > 0;
  const showDocs = typing;
  const nothing =
    otherTeamPages.length === 0 &&
    matched.length === 0 &&
    ownedMatched.length === 0 &&
    here.length === 0 &&
    elsewhere.length === 0;

  const rowIds = React.useMemo(
    () => [
      ...(showRecents ? recents.map((r) => `recent:${r.id}`) : []),
      ...matched.map((e) => e.id),
      ...here.map((h) => h.id),
      ...ownedMatched.map((e) => e.id),
      ...(hiddenPages > 0 ? [MORE_PAGES_ROW] : []),
      ...elsewhere.map((h) => h.id),
      ...otherTeamPages.map((e) => e.id),
      ...(showDocs ? [DOCS_ROW] : []),
    ],
    [
      showRecents,
      recents,
      matched,
      here,
      ownedMatched,
      hiddenPages,
      elsewhere,
      otherTeamPages,
      showDocs,
    ],
  );
  const userMoved = React.useRef(false);
  const [moved, setMoved] = React.useState<{ q: string; value: string } | null>(
    null,
  );
  const selected =
    moved && moved.q === query && rowIds.includes(moved.value)
      ? moved.value
      : (rowIds[0] ?? "");

  return (
    <Command
      shouldFilter={false}
      value={selected}
      onValueChange={(next) => {
        if (!userMoved.current) return;
        userMoved.current = false;
        setMoved({ q: query, value: next });
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <CommandPrimitive.Input
          value={query}
          onValueChange={setQuery}
          onKeyDown={(e) => {
            if (
              e.key === "ArrowDown" ||
              e.key === "ArrowUp" ||
              e.key === "Home" ||
              e.key === "End"
            ) {
              userMoved.current = true;
            }
          }}
          placeholder={t("search")}
          className="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
      </div>

      <CommandList
        onMouseMove={() => {
          userMoved.current = true;
        }}
        style={{
          height: "min(calc(var(--cmdk-list-height) + 1rem), 24rem)",
        }}
        className="max-h-96 min-h-0 overscroll-contain p-2 transition-[height] duration-200 ease-out max-md:h-auto! max-md:max-h-none max-md:flex-1 max-md:transition-none"
      >
        {nothing && !loading && (
          <div className="flex flex-col items-center py-8 text-center">
            <PaletteEmptyArt className="mb-3" />
            <p className="text-sm">{t("palette.noResults")}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("palette.noResultsHint")}
            </p>
          </div>
        )}

        {showRecents && (
          <CommandGroup heading={t("palette.recent")}>
            {recents.map((r) => (
              <CommandItem
                key={r.id}
                value={`recent:${r.id}`}
                onSelect={() => go(r.id, r.label, r.href)}
              >
                <History className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{r.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {groupBy(matched).map(([group, entries]) => (
          <CommandGroup key={group} heading={group}>
            {entries.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onChoose={runEntry} />
            ))}
          </CommandGroup>
        ))}

        {groupBy(here).map(([group, rows]) => (
          <CommandGroup key={group} heading={group}>
            {rows.map((hit) => (
              <HitRow key={hit.id} hit={hit} onChoose={openHit} />
            ))}
          </CommandGroup>
        ))}

        {ownedMatched.length > 0 && (
          <CommandGroup heading={t("nav.group.pages")}>
            {ownedMatched.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onChoose={runEntry} />
            ))}
            {hiddenPages > 0 && (
              <CommandItem
                value={MORE_PAGES_ROW}
                onSelect={() => setExpandedPages(query)}
              >
                <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate text-muted-foreground">
                  {t("palette.showMore", { count: hiddenPages })}
                </span>
              </CommandItem>
            )}
          </CommandGroup>
        )}

        {(elsewhere.length > 0 || otherTeamPages.length > 0) && (
          <CommandGroup heading={t("palette.otherTeams")}>
            {elsewhere.map((hit) => (
              <HitRow key={hit.id} hit={hit} onChoose={openHit} showTeam />
            ))}
            {otherTeamPages.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onChoose={runEntry} />
            ))}
          </CommandGroup>
        )}

        {loading && result === null && (
          <CommandGroup heading={t("palette.resources")}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="mx-1 my-1 h-9 rounded-md" />
            ))}
          </CommandGroup>
        )}

        {failed && (
          <p className="px-3 py-3 text-xs text-muted-foreground">
            {t("palette.failed")}
          </p>
        )}

        {showDocs && (
          <CommandGroup heading={t("palette.docs")}>
            <CommandItem
              value={DOCS_ROW}
              onSelect={() => {
                closePalette();
                window.open(docsUrl("docs.home", locale), "_blank", "noopener");
              }}
            >
              <BookOpen className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{t("palette.searchDocs")}</span>
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>

      <div
        aria-hidden
        className="flex h-11 shrink-0 items-center gap-4 border-t border-border bg-surface px-4 text-xs text-muted-foreground max-md:hidden"
      >
        <Hint chord="↵" label={t("palette.select")} />
        <span className="ml-auto flex items-center gap-1.5">
          <PaletteKbd />
          {t("palette.close")}
        </span>
      </div>
    </Command>
  );
}

function Hint({ chord, label }: { chord: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <kbd className="font-sans text-xs text-muted-foreground/70">{chord}</kbd>
      {label}
    </span>
  );
}
