import { redirect } from "next/navigation";

import type { listMyTeams } from "@/lib/data/teams";
import {
  PasswordChangeRequiredError,
  TwoFactorRequiredError,
} from "@/lib/membership";
import { userHasPasskey } from "@/lib/passkey-policy";
import { passkeyRelyingParty, publicBaseUrl } from "@/lib/public-url";
import { adminAwaitingTwoFactor } from "@/lib/auth/staff-two-factor";
import { FinishSetupScreen } from "@/components/auth/finish-setup-screen";
import { TwoFactorLockScreen } from "@/components/settings/security/two-factor-lock-screen";
import { NoTeamAccessScreen } from "@/components/teams/no-team-access";

type MyTeam = Awaited<ReturnType<typeof listMyTeams>>[number];

/** Null when the URL names one of `teams`; an id is redirected to its slug at `rest`, anything else has no access. */
export function wrongTeamScreen(teams: MyTeam[], addressed: string, rest = "") {
  if (teams.some((t) => t.slug === addressed)) return null;
  const byId = teams.find((t) => t.id === addressed);
  if (byId) redirect(`/${byId.slug}${rest}`);
  return <NoTeamAccessScreen teams={teams} />;
}

/** An admin of an instance with Origin without two-factor gets only the screen that turns it on. */
export async function staffLockScreen(userId: string) {
  if (!(await adminAwaitingTwoFactor(userId))) return null;
  return (
    <TwoFactorLockScreen staff hasPasskey={await userHasPasskey(userId)} />
  );
}

/** The screen a team shows instead of its pages while it locks the member out; any other error is rethrown. */
export async function lockedTeamScreen(
  e: unknown,
  user: { id: string; email: string },
  teams: MyTeam[],
) {
  if (e instanceof PasswordChangeRequiredError)
    return <FinishSetupScreen email={user.email} />;
  if (e instanceof TwoFactorRequiredError)
    return (
      <TwoFactorLockScreen
        reason={e.reason}
        hasPasskey={await userHasPasskey(user.id)}
        panelUrl={publicBaseUrl()}
        rpId={passkeyRelyingParty()?.rpId ?? null}
        otherTeams={teams
          .filter((t) => t.id !== e.teamId)
          .map((t) => ({
            id: t.id,
            name: t.name,
            slug: t.slug,
            avatarUrl: t.avatarUrl,
          }))}
      />
    );
  throw e;
}
