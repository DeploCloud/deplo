"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AuthChrome,
  LogoIntro,
  useLogoIntro,
} from "@/components/auth/auth-chrome";
import {
  AccountStep,
  EMPTY_TEAM,
  newAccountDraft,
  StepDots,
  TeamStep,
} from "@/components/auth/wizard-steps";
import { useStepSwap } from "@/components/apps/wizard/wizard-card";
import { useUrlStep } from "@/lib/wizard-step";
import { ErrorBanner } from "@/components/auth/error-banner";
import { SoftIn } from "@/components/motion/stagger";
import { SoftSwap } from "@/components/motion/step-swap";
import { Button } from "@/components/ui/button";
import { gql, gqlAction, GraphQLRequestError } from "@/lib/graphql-client";
import { PRODUCT } from "@/lib/branding/current";

const COMPLETE_SETUP = /* GraphQL */ `
  mutation CompleteSetup(
    $username: String
    $teamName: String!
    $name: String!
    $email: String!
    $password: String!
    $image: String
    $teamImage: String
    $key: String
  ) {
    completeSetup(
      username: $username
      teamName: $teamName
      name: $name
      email: $email
      password: $password
      image: $image
      teamImage: $teamImage
      key: $key
    ) {
      viewer {
        id
      }
    }
  }
`;

const FINISH_SETUP = /* GraphQL */ `
  mutation FinishSetup(
    $username: String
    $teamName: String!
    $name: String!
    $password: String!
    $image: String
    $teamImage: String
  ) {
    finishSetup(
      username: $username
      teamName: $teamName
      name: $name
      password: $password
      image: $image
      teamImage: $teamImage
    ) {
      viewer {
        id
      }
    }
  }
`;

const INTRO_SEEN = "deplo.onboarding-intro";

function errorField(err: unknown): string | null {
  if (!(err instanceof GraphQLRequestError)) return null;
  const field = err.errors[0]?.extensions?.field;
  return typeof field === "string" ? field : null;
}

// `finishEmail` is the account the installer created; the wizard then replaces its temporary password.
export function OnboardingWizard({
  setupKey = null,
  finishEmail,
}: {
  setupKey?: string | null;
  finishEmail?: string;
}) {
  const t = useTranslations("auth.onboarding");
  const tw = useTranslations("auth.wizard");
  const tc = useTranslations("common");
  const { phase, markSeen } = useLogoIntro(INTRO_SEEN);
  // Finishing setup stands in for whatever page was asked for, so that address is left alone.
  const url = useUrlStep<"account" | "team">("account", !finishEmail);
  const { step, leaving, go } = useStepSwap("account", url);
  // The account draft lives only in this tab, so a fresh load always starts on it.
  url.settle(["account", "team"], (s) => s === "account");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [account, setAccount] = React.useState(() => ({
    ...newAccountDraft(),
    email: finishEmail ?? "",
  }));
  const [team, setTeam] = React.useState(EMPTY_TEAM);

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const fields = {
          username: account.handleEdited ? account.handle : null,
          teamName: team.name,
          name: account.name,
          password: account.password,
          image: account.image,
          teamImage: team.image,
        };
        if (finishEmail) await gql(FINISH_SETUP, fields);
        else
          await gql(COMPLETE_SETUP, {
            ...fields,
            email: account.email,
            key: setupKey,
          });
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so every layout reads the new session
        window.location.assign("/?welcome=1");
      } catch (err) {
        setError(err instanceof Error ? err.message : t("failed"));
        if (errorField(err) === "password") go("account", "back");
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
          <SoftSwap key={step} leaving={leaving}>
            <SoftIn>
              <ErrorBanner error={error} className="mb-5" />
            </SoftIn>
            {step === "account" ? (
              <AccountStep
                draft={account}
                onChange={setAccount}
                description={
                  finishEmail ? t("finishDescription") : t("description")
                }
                emailLocked={Boolean(finishEmail)}
                note={
                  <p className="flex items-start gap-2 text-xs text-muted-foreground">
                    <ShieldCheck className="mt-px size-3.5 shrink-0" />
                    {t("adminNote")}
                  </p>
                }
                submitLabel={tc("continue")}
                onSubmit={() => {
                  markSeen();
                  go("team", "forward");
                }}
              />
            ) : (
              <TeamStep
                draft={team}
                onChange={setTeam}
                submitLabel={tw("createTeam")}
                onBack={() => go("account", "back")}
                pending={pending}
                note={
                  <p className="text-xs text-muted-foreground">
                    {t("usageNote", { product: PRODUCT })}
                  </p>
                }
                onSubmit={submit}
              />
            )}
          </SoftSwap>
          <StepDots
            steps={[
              { id: "account", label: tw("steps.account") },
              { id: "team", label: tw("steps.team") },
            ]}
            current={step}
          />
          {finishEmail && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-4 w-full"
              onClick={async () => {
                await gqlAction(`mutation { logout }`, {});
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the signed-out session's cached pages
                window.location.assign("/login");
              }}
            >
              {tc("signOut")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
