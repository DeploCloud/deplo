"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { canSee } from "@/components/layout/nav-config/nav-item";
import {
  countOwnedPages,
  isNamedBy,
  matchEntries,
  matchOwnedPages,
  ownedPageEntries,
  teamPageEntries,
  staticEntries,
} from "@/lib/command-palette/entries";
import { foldQuery } from "@/lib/match-query";
import type { BreadcrumbGraph } from "@/lib/breadcrumb-model";

const OWNED_CAP = 6;

export function useEntryMatches({
  query,
  teams,
  teamId,
  breadcrumb,
  capabilities,
  isAdmin,
}: {
  query: string;
  teams: {
    id: string;
    name: string;
    slug: string;
    avatarUrl?: string | null;
  }[];
  teamId: string;
  breadcrumb: BreadcrumbGraph;
  capabilities: string[];
  isAdmin: boolean;
}) {
  const t = useTranslations("shell");
  const caps = React.useMemo(() => new Set(capabilities), [capabilities]);

  const catalogue = React.useMemo(
    () => staticEntries(t).filter((e) => canSee(e, caps, isAdmin)),
    [t, caps, isAdmin],
  );

  // A page found only by a keyword comes after the apps and databases the query names.
  const [matched, loose] = React.useMemo(() => {
    const all = matchEntries(catalogue, query);
    return [
      all.filter((e) => isNamedBy(e, query)),
      all.filter((e) => !isNamedBy(e, query)),
    ];
  }, [catalogue, query]);

  const typing = Boolean(foldQuery(query));
  const owned = React.useMemo(
    () =>
      typing ? ownedPageEntries(breadcrumb.apps, breadcrumb.databases, t) : [],
    [breadcrumb, typing, t],
  );
  const visibleOwned = React.useMemo(
    () => owned.filter((e) => canSee(e, caps, isAdmin)),
    [owned, caps, isAdmin],
  );
  const [expandedPages, setExpandedPages] = React.useState<string | null>(null);
  const pagesExpanded = expandedPages === query;
  const ownedTotal = React.useMemo(
    () => countOwnedPages(visibleOwned, query),
    [visibleOwned, query],
  );
  const ownedMatched = React.useMemo(
    () =>
      matchOwnedPages(
        visibleOwned,
        query,
        pagesExpanded ? Number.POSITIVE_INFINITY : OWNED_CAP,
      ),
    [visibleOwned, query, pagesExpanded],
  );
  const hiddenPages = ownedTotal - ownedMatched.length;

  const otherTeamPages = React.useMemo(
    () =>
      typing
        ? matchEntries(
            teamPageEntries(teams, teamId, t).filter((e) =>
              canSee(e, caps, isAdmin),
            ),
            query,
          )
        : [],
    [typing, query, teams, teamId, caps, isAdmin, t],
  );

  return {
    typing,
    matched,
    loose,
    ownedMatched,
    hiddenPages,
    otherTeamPages,
    setExpandedPages,
  };
}
