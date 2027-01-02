"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useHasOrigin } from "@/components/teams/team-plan";
import { gql } from "@/lib/graphql-client";

const EMPTIES_TEAM = /* GraphQL */ `
  query ($appIds: [ID!], $folderIds: [ID!], $projectIds: [ID!]) {
    deletingEmptiesTeam(
      appIds: $appIds
      folderIds: $folderIds
      projectIds: $projectIds
    )
  }
`;

/** What goes with a team's last App; `many` when more than one App may be leaving. */
export function useTeamGoesText(): (many: boolean) => string {
  const t = useTranslations("teams.lastApp");
  const hasOrigin = useHasOrigin();
  return (many) =>
    many
      ? t(hasOrigin ? "manyOrigin" : "many")
      : t(hasOrigin ? "oneOrigin" : "one");
}

/** Asked each time a delete dialog opens. Until it answers, `goes` is false and the server refuses to take a team down. */
export function useTeamGoes(
  open: boolean,
  what: { appIds?: string[]; folderIds?: string[]; projectIds?: string[] },
): boolean {
  const key = JSON.stringify(what);
  const [goesFor, setGoesFor] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    gql<{ deletingEmptiesTeam: boolean }>(EMPTIES_TEAM, JSON.parse(key))
      .then((d) => {
        if (!cancelled) setGoesFor(d.deletingEmptiesTeam ? key : null);
      })
      .catch(() => {
        if (!cancelled) setGoesFor(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, key]);
  return open && goesFor === key;
}
