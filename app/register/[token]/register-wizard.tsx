"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AuthChrome,
  LogoIntro,
  useLogoIntro,
} from "@/components/auth/auth-chrome";
import {
  AccountStep,
  draftHandle,
  EMPTY_TEAM,
  newAccountDraft,
  StepDots,
  TeamStep,
} from "@/components/auth/wizard-steps";
import { useStepSwap } from "@/components/apps/wizard/wizard-card";
import { useUrlStep } from "@/lib/wizard-step";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { Collapse } from "@/components/ui/field-error";
import { gql } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";

const REGISTER = /* GraphQL */ `
  mutation Register(
    $token: String!
    $username: String!
    $name: String!
    $email: String!
    $password: String!
    $teamName: String
    $image: String
    $teamImage: String
  ) {
    registerThroughLink(
      token: $token
      username: $username
      name: $name
      email: $email
      password: $password
      teamName: $teamName
      image: $image
      teamImage: $teamImage
    ) {
      viewer {
        id
      }
    }
  }
`;

export function RegisterWizard({
  token,
  mode,
  teams,
  prefill,
}: {
  token: string;
  mode: "own_team" | "existing_teams";
  teams: { name: string; avatarUrl: string | null }[];
  prefill: { name: string; email: string };
}) {
  const t = useTranslations("auth.register");
  const tw = useTranslations("auth.wizard");
  const tc = useTranslations("common");
  const ownTeam = mode === "own_team";
  const { phase } = useLogoIntro();
  const url = useUrlStep<"account" | "team">("account", ownTeam);
  const { step, leaving, go } = useStepSwap("account", url);
  // The account draft lives only in this tab, so a fresh load always starts on it.
  url.settle(["account", "team"], (s) => s === "account");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [account, setAccount] = React.useState(() => ({
    ...newAccountDraft(),
    ...prefill,
  }));
  const [team, setTeam] = React.useState(EMPTY_TEAM);

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        await gql(REGISTER, {
          token,
          username: draftHandle(account),
          name: account.name,
          email: account.email,
          password: account.password,
          image: account.image,
          teamName: ownTeam ? team.name : null,
          teamImage: ownTeam ? team.image : null,
        });
        toast.success(t("welcomeToast"));
        window.location.assign("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : t("failed"));
      }
    });
  }

  if (phase === "boot") return null;

  return (
    <>
      <LogoIntro phase={phase} />
      <AuthChrome hidden={phase !== "steps"} />
      {phase === "steps" && (
        <div className="w-full max-w-sm">
          <div key={step} className={cn(leaving && "animate-soft-out")}>
            <Collapse open={Boolean(error)} className="animate-soft-in">
              <div className="mb-5 flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive-wash-strong px-3 py-2 text-sm text-destructive">
                <AlertCircle className="size-4 shrink-0" />
                {error}
              </div>
            </Collapse>
            {step === "account" ? (
              <AccountStep
                draft={account}
                onChange={setAccount}
                description={t("description")}
                note={
                  <p className="flex items-start gap-2 text-xs text-muted-foreground">
                    <ShieldCheck className="mt-px size-3.5 shrink-0" />
                    {t("twoFactorNote")}
                  </p>
                }
                submitLabel={ownTeam ? tc("continue") : t("createAccount")}
                pending={!ownTeam && pending}
                onSubmit={() => (ownTeam ? go("team", "forward") : submit())}
              >
                {!ownTeam && teams.length > 0 && (
                  <p className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-2 text-sm text-muted-foreground">
                    <span>{t("youWillJoin")}</span>
                    {teams.map((t, i) => (
                      <span
                        key={t.name}
                        className="inline-flex items-center gap-1.5 font-medium text-foreground"
                      >
                        <TeamAvatar
                          name={t.name}
                          avatarUrl={t.avatarUrl}
                          size="sm"
                        />
                        {t.name}
                        {i < teams.length - 1 ? "," : "."}
                      </span>
                    ))}
                  </p>
                )}
              </AccountStep>
            ) : (
              <TeamStep
                draft={team}
                onChange={setTeam}
                submitLabel={tw("createTeam")}
                onBack={() => go("account", "back")}
                pending={pending}
                onSubmit={submit}
              />
            )}
          </div>
          {ownTeam && (
            <StepDots
              steps={[
                { id: "account", label: tw("steps.account") },
                { id: "team", label: tw("steps.team") },
              ]}
              current={step}
            />
          )}
        </div>
      )}
    </>
  );
}
