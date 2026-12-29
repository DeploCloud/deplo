"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { EMPTY_TEAM, TeamStep } from "@/components/auth/wizard-steps";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import { ReaderTime } from "@/components/shared/reader-time";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";

const CREATE_TEAM = /* GraphQL */ `
  mutation CreateTeam($name: String!, $image: String) {
    createTeam(name: $name, image: $image) {
      id
    }
  }
`;

const KEEP_TEAM = /* GraphQL */ `
  mutation KeepTeam($teamId: ID!) {
    cancelTeamClosure(teamId: $teamId)
  }
`;

interface ClosingTeam {
  id: string;
  name: string;
  closesAt: string;
  closureHeld: boolean;
}

export function WelcomeCreateTeam({
  userName,
  closing,
}: {
  userName: string;
  /** An instance admin's own teams on their way out, each one still theirs to keep. */
  closing: ClosingTeam[];
}) {
  const t = useTranslations("teams");
  const [pending, startTransition] = React.useTransition();
  const [team, setTeam] = React.useState(EMPTY_TEAM);

  function create() {
    startTransition(async () => {
      const res = await gqlAction(CREATE_TEAM, {
        name: team.name,
        image: team.image,
      });
      if (res.ok) {
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so every layout reads the new team
        window.location.assign("/");
      } else toast.error(res.error);
    });
  }

  return (
    <div className="w-full max-w-sm">
      <TeamStep
        draft={team}
        onChange={setTeam}
        title={t("welcome.title", { name: userName })}
        description={
          <>
            {t("welcome.description")} <DocsLink topic="team.overview" />
          </>
        }
        submitLabel={t("create.submit")}
        pending={pending}
        onSubmit={create}
      />
      {closing.length > 0 && (
        <div className="mt-6 divide-y divide-border rounded-xl border border-border">
          {closing.map((c) => (
            <KeepTeam key={c.id} team={c} />
          ))}
        </div>
      )}
    </div>
  );
}

function KeepTeam({ team }: { team: ClosingTeam }) {
  const t = useTranslations("teams.lifecycle.admin");
  const f = useFormats();
  return (
    <div className="flex items-center justify-between gap-3 p-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{team.name}</p>
        <p className="text-xs text-muted-foreground">
          {team.closureHeld ? (
            `${t("status.held")}. ${t("status.heldTip")}`
          ) : (
            <ReaderTime>
              {t("status.closing", { date: f.date(team.closesAt) })}
            </ReaderTime>
          )}
        </p>
      </div>
      <ConfirmAction
        trigger={
          <Button variant="outline" size="sm">
            {t("cancelClose")}
          </Button>
        }
        variant="default"
        title={t("cancelCloseTitle", { team: team.name })}
        description={t("cancelCloseDescription")}
        confirmLabel={t("cancelClose")}
        successMessage={t("closeCancelled")}
        onConfirm={async () => {
          const res = await gqlAction(KEEP_TEAM, { teamId: team.id });
          if (res.ok) {
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so every layout reads the kept team
            window.location.assign("/");
          }
          return res;
        }}
      />
    </div>
  );
}
