import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth/current-user";
import {
  consentScope,
  getOAuthClientForConsent,
  listConnectableTeamIds,
} from "@/lib/data/mcp-clients";
import {
  PasswordChangeRequiredError,
  TwoFactorRequiredError,
} from "@/lib/membership";
import { rebuildOauthQuery } from "@/lib/auth/oauth-query";
import { publicBaseUrl } from "@/lib/public-url";
import { listMyTeams } from "@/lib/data/teams";
import { UserError } from "@/lib/i18n/user-error";
import { lockedTeamScreen } from "@/components/teams/team-gate";
import { ConsentForm } from "@/components/oauth/consent-form";
import { ConsentRefusal } from "@/components/oauth/consent-refusal";

export async function generateMetadata() {
  const t = await getTranslations("oauth.consent");
  return { title: t("authorize") };
}

export default async function OAuthConsentPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const params = await props.searchParams;
  const clientId = typeof params.client_id === "string" ? params.client_id : "";
  const scope = typeof params.scope === "string" ? params.scope : "";

  const oauthQuery = rebuildOauthQuery(params);

  if (!clientId) redirect("/settings/agents");
  const t = await getTranslations("oauth.refusal");

  if (typeof params.sig !== "string" || !params.sig)
    return (
      <ConsentRefusal title={t("invalidTitle")} detail={t("invalidDetail")} />
    );

  const publicOrigin = publicBaseUrl();

  const client = await getOAuthClientForConsent(
    clientId,
    typeof params.redirect_uri === "string" ? params.redirect_uri : null,
  );
  if (!client)
    return (
      <ConsentRefusal title={t("unknownTitle")} detail={t("unknownDetail")} />
    );

  const noTeams = (
    <ConsentRefusal
      clientName={client.name}
      title={t("noTeamsTitle")}
      detail={t("noTeamsDetail")}
    />
  );
  const connectableTeamIds = await listConnectableTeamIds();
  let shown: Awaited<ReturnType<typeof consentScope>>;
  try {
    shown = await consentScope(connectableTeamIds);
  } catch (e) {
    // Both extend UserError, so they are asked for first.
    if (
      e instanceof TwoFactorRequiredError ||
      e instanceof PasswordChangeRequiredError
    )
      return lockedTeamScreen(e, user, await listMyTeams());
    // No team, or only part of the ones they have.
    if (e instanceof UserError) return noTeams;
    throw e;
  }
  if (connectableTeamIds.length === 0) return noTeams;
  const { tree, activeTeamId } = shown;

  return (
    <ConsentForm
      client={client}
      scope={scope}
      oauthQuery={oauthQuery}
      tree={tree}
      activeTeamId={activeTeamId}
      connectableTeamIds={connectableTeamIds}
      publicOrigin={publicOrigin}
      username={user.name || user.username}
    />
  );
}
