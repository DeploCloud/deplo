"use client";

import * as React from "react";
import { Link2, Users } from "lucide-react";
import { useTranslations } from "next-intl";

import { TeamAvatar, UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toggleValue } from "@/components/env/env-filters/facet-options";
import { CopyButton } from "@/components/shared/copy-button";
import { DownloadButton } from "@/components/shared/download-button";
import { EmptyState } from "@/components/shared/empty-state";
import { ListToolbar } from "@/components/shared/list-toolbar";
import { StepShell } from "./step-shell";
import { useSourceCopy, type SourceKind, stepDocs } from "./sources";
import {
  filterPeople,
  hasLink,
  linkGroups,
  linksCsv,
  linksTsv,
  mergePeople,
  notesFor,
  teamsOf,
  type MergedPerson,
  type PersonLanding,
} from "./people";
import type { Invite } from "./types";
import { NoPeopleMatchArt, NobodyToBringArt } from "@/components/art/settings";
import { Spinner } from "@/components/ui/spinner";

export interface PeopleGroup {
  key: string;
  team: { name: string; avatarUrl: string | null };
  people: Invite[];
  inviteLink: string | null;
  minting: boolean;
  onMintLink: () => void;
}

export function PeopleStep({
  kind,
  groups,
  onContinue,
}: {
  kind: SourceKind | null;
  groups: PeopleGroup[];
  onContinue: () => void;
}) {
  const t = useTranslations("migrations.people");
  const tc = useTranslations("common");
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = React.useState<string[]>([]);

  const panel = useSourceCopy(kind).mention;
  const people = React.useMemo(() => mergePeople(groups), [groups]);
  const teams = teamsOf(people);
  const shown = filterPeople(people, query, picked);
  const avatars = new Map(groups.map((g) => [g.team.name, g.team.avatarUrl]));
  const teamOptions = teams.map((team) => ({
    value: team,
    label: team,
    leading: <TeamAvatar name={team} avatarUrl={avatars.get(team)} size="xs" />,
  }));
  const teamCounts = Object.fromEntries(
    teams.map((team) => [
      team,
      people.filter((p) => p.landings.some((l) => l.team === team)).length,
    ]),
  );
  const anyLink = people.some(hasLink);
  const single = groups.length === 1;

  return (
    <StepShell
      hero
      title={t("title", { panel })}
      docs={stepDocs(kind, "people")}
      lead={t("lead")}
    >
      {people.length === 0 ? (
        <EmptyState
          graphic={<NobodyToBringArt />}
          title={t("emptyTitle")}
          description={
            single
              ? t("emptyOneTeam", { panel })
              : t("emptyDescription", { panel })
          }
        />
      ) : (
        <>
          {people.length > 1 && (
            <ListToolbar
              query={query}
              onQuery={setQuery}
              placeholder={t("search")}
              facets={[
                {
                  id: "team",
                  label: t("team"),
                  icon: Users,
                  options: teamOptions,
                  counts: teamCounts,
                  values: picked,
                  onChange: setPicked,
                  searchable: true,
                },
              ]}
              action={
                anyLink && (
                  <div className="flex gap-2">
                    <CopyButton
                      label={t("copyAll")}
                      value={() => linksTsv(shown)}
                      className="h-9 px-4 text-sm"
                    />
                    <DownloadButton
                      label="CSV"
                      filename="deplo-invite-links.csv"
                      value={() => linksCsv(shown)}
                      className="h-9 px-4 text-sm"
                    />
                  </div>
                )
              }
            />
          )}

          {teams.length === 1 && (
            <div className="flex items-center gap-2 text-sm">
              <TeamAvatar
                name={groups[0]!.team.name}
                avatarUrl={groups[0]!.team.avatarUrl}
                size="sm"
              />
              <span className="min-w-0 truncate font-medium">
                {groups[0]!.team.name}
              </span>
            </div>
          )}

          {shown.length === 0 ? (
            <EmptyState
              graphic={<NoPeopleMatchArt />}
              title={t("noMatchTitle")}
              description={t("noMatchDescription")}
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {shown.map((p) => (
                <PersonCard
                  key={p.email}
                  person={p}
                  panel={panel}
                  activeTeams={picked}
                  onPickTeam={
                    teams.length > 1
                      ? (team) => setPicked((v) => toggleValue(v, team))
                      : null
                  }
                />
              ))}
            </div>
          )}

          {!single && <ExtraLinks groups={groups} panel={panel} />}
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {single ? <ExtraLink group={groups[0]!} /> : <span />}
        <Button onClick={onContinue}>{tc("continue")}</Button>
      </div>
    </StepShell>
  );
}

function PersonCard({
  person,
  panel,
  activeTeams,
  onPickTeam,
}: {
  person: MergedPerson;
  panel: string;
  activeTeams: string[];
  onPickTeam: ((team: string) => void) | null;
}) {
  const t = useTranslations("migrations.people");
  const links = linkGroups(person);
  const notes = notesFor(person);
  const named = person.name.trim().length > 0;

  return (
    <div className="flex h-full flex-col gap-3 rounded-xl border border-border bg-background p-4">
      <div className="flex w-full items-center gap-3">
        <UserAvatar
          name={person.name}
          username={person.email}
          avatarUrl={person.avatarUrl}
          size="lg"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            {named ? person.name : person.email}
          </p>
          {named && (
            <p className="truncate text-xs text-muted-foreground">
              {person.email}
            </p>
          )}
          {person.sourceRole && (
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {t("roleOn", { role: person.sourceRole, panel })}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {person.hasAccount && <Badge variant="info">{t("hasAccount")}</Badge>}
        {onPickTeam &&
          person.landings.map((l) => (
            <TeamChip
              key={l.team}
              landing={l}
              active={activeTeams.includes(l.team)}
              onPick={onPickTeam}
            />
          ))}
      </div>

      <div className="mt-auto space-y-2 border-t border-border pt-3">
        {links.map((g) => (
          <div key={g.link} className="space-y-1">
            <div className="flex items-center gap-2">
              <Input readOnly value={g.link} className="h-8 min-w-0 flex-1" />
              <CopyButton value={g.link} />
            </div>
            {links.length > 1 && (
              <p className="text-xs text-muted-foreground">
                {g.teams.join(", ")}
              </p>
            )}
          </div>
        ))}
        {notes.map((n) => (
          <p key={n.message} className="text-xs text-muted-foreground">
            {n.teams.length > 0 && `${n.teams.join(", ")}: `}
            {n.message}
          </p>
        ))}
      </div>
    </div>
  );
}

function TeamChip({
  landing,
  active,
  onPick,
}: {
  landing: PersonLanding;
  active: boolean;
  onPick: (team: string) => void;
}) {
  const variant =
    landing.outcome === "failed" ? "destructive" : active ? "default" : "muted";
  return (
    <Badge asChild variant={variant} className="gap-1.5 font-normal">
      <button
        type="button"
        onClick={() => onPick(landing.team)}
        className="cursor-pointer"
      >
        <TeamAvatar
          name={landing.team}
          avatarUrl={landing.teamAvatarUrl}
          size="xs"
        />
        <span className="max-w-32 truncate">{landing.team}</span>
      </button>
    </Badge>
  );
}

function ExtraLinks({
  groups,
  panel,
}: {
  groups: PeopleGroup[];
  panel: string;
}) {
  const t = useTranslations("migrations.people");
  return (
    <section className="space-y-3 rounded-xl border border-border bg-background p-3">
      <p className="text-sm font-medium">{t("somebodyElse", { panel })}</p>
      {groups.map((g) => (
        <div
          key={g.key}
          className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
        >
          <span className="flex items-center gap-2 text-sm sm:min-w-32">
            <TeamAvatar
              name={g.team.name}
              avatarUrl={g.team.avatarUrl}
              size="sm"
            />
            <span className="min-w-0 truncate">{g.team.name}</span>
          </span>
          <ExtraLink group={g} />
        </div>
      ))}
    </section>
  );
}

function ExtraLink({ group: g }: { group: PeopleGroup }) {
  const t = useTranslations("migrations.people");
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <Button
        variant="outline"
        onClick={g.onMintLink}
        disabled={g.minting}
        className="w-full sm:w-56"
      >
        {g.minting ? (
          <Spinner className="size-4" />
        ) : (
          <Link2 className="size-4" />
        )}
        {g.inviteLink ? t("anotherLink") : t("extraLink")}
      </Button>
      {g.inviteLink && (
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Input readOnly value={g.inviteLink} className="min-w-0 flex-1" />
          <CopyButton value={g.inviteLink} />
        </div>
      )}
    </div>
  );
}
