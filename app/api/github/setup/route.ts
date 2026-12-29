import { NextResponse, type NextRequest } from "next/server";
import { currentSessionId, getCurrentUser } from "@/lib/auth/current-user";
import { runWithIdentity } from "@/lib/auth/request-context";
import { resolveInstallationAccount } from "@/lib/github/app";
import { readConnectState } from "@/lib/github/manifest";
import { upsertInstallation } from "@/lib/data/git/github";
import { resolvePublicBaseUrl } from "@/lib/public-url";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { withRequestLocale } from "@/lib/i18n/request";

export const GET = withRequestLocale(async function GET(request: NextRequest) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  const origin = resolvePublicBaseUrl(request.headers);
  const settings = new URL("/settings/git", origin);

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));

  const idParam = request.nextUrl.searchParams.get("installation_id");
  const installationId = Number(idParam);
  if (!idParam || !Number.isInteger(installationId) || installationId <= 0) {
    settings.searchParams.set("git", "error");
    return NextResponse.redirect(settings);
  }

  try {
    const resolved = await resolveInstallationAccount(installationId);
    if (!resolved) {
      settings.searchParams.set("git", "error");
      return NextResponse.redirect(settings);
    }
    // The App's own team, not the last one visited: a second tab may be open on another team.
    await runWithIdentity(
      {
        userId: user.id,
        teamId: resolved.app.teamId,
        sessionId: (await currentSessionId()) ?? undefined,
      },
      () =>
        upsertInstallation({
          appDbId: resolved.app.id,
          installationId: resolved.account.installationId,
          accountLogin: resolved.account.accountLogin,
          accountType: resolved.account.accountType,
          avatarUrl: resolved.account.avatarUrl,
        }),
    );
    const back =
      readConnectState(request.nextUrl.searchParams.get("state"), user.id)
        ?.returnTo ?? null;
    const done = back ? new URL(back, origin) : settings;
    done.searchParams.set("git", "connected");
    return NextResponse.redirect(done);
  } catch {
    settings.searchParams.set("git", "error");
    return NextResponse.redirect(settings);
  }
});
