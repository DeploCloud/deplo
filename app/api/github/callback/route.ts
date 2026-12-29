import { NextResponse, type NextRequest } from "next/server";
import { currentSessionId, getCurrentUser } from "@/lib/auth/current-user";
import { runWithIdentity } from "@/lib/auth/request-context";
import {
  exchangeManifestCode,
  readConnectState,
  signConnectState,
} from "@/lib/github/manifest";
import { createGithubApp } from "@/lib/data/git/github";
import { completeGithubUserAuthorize } from "@/lib/data/git/github-user";
import { readUserAuthorizeState } from "@/lib/github/user-token";
import { resolveManifestBaseUrl, resolvePublicBaseUrl } from "@/lib/public-url";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { withRequestLocale } from "@/lib/i18n/request";

export const GET = withRequestLocale(async function GET(request: NextRequest) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  const origin = resolvePublicBaseUrl(request.headers);
  const settings = new URL("/settings/git", origin);

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");

  // The team it was started in, not the last one visited: a second tab may be open on another team.
  const sessionId = (await currentSessionId()) ?? undefined;
  const inTeam = <T>(teamId: string, fn: () => Promise<T>) =>
    runWithIdentity({ userId: user.id, teamId, sessionId }, fn);

  // A person signing in to GitHub to create a repository in their own account.
  const signIn = readUserAuthorizeState(state, user.id);
  if (signIn) {
    const back = new URL(signIn.returnTo ?? "/new", origin);
    if (!code) back.searchParams.set("github", "denied");
    else {
      const ok = await inTeam(signIn.teamId, () =>
        completeGithubUserAuthorize(
          signIn.appId,
          code,
          resolveManifestBaseUrl(),
        ),
      ).then(
        () => true,
        () => false,
      );
      if (!ok) back.searchParams.set("github", "error");
    }
    return NextResponse.redirect(back);
  }

  const started = readConnectState(state, user.id);
  if (!started) {
    settings.searchParams.set("git", "state_error");
    return NextResponse.redirect(settings);
  }
  if (!code) {
    settings.searchParams.set("git", "error");
    return NextResponse.redirect(settings);
  }

  try {
    const conversion = await exchangeManifestCode(code);
    await inTeam(started.teamId, () => createGithubApp(conversion));
    const install = new URL(`${conversion.html_url}/installations/new`);
    if (started.returnTo) {
      install.searchParams.set(
        "state",
        signConnectState(user.id, started.teamId, started.returnTo),
      );
    }
    return NextResponse.redirect(install);
  } catch {
    settings.searchParams.set("git", "error");
    return NextResponse.redirect(settings);
  }
});
