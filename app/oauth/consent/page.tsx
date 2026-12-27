import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth/current-user";
import {
  getOAuthClientForConsent,
  listConnectableTeamIds,
} from "@/lib/data/mcp-clients";
import { listScopeTree } from "@/lib/data/tokens/scope-tree";
import { requireActiveTeamId } from "@/lib/membership";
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

async function scopeTreeHere() {
  const activeTeamId = await requireActiveTeamId();
  return { activeTeamId, tree: await listScopeTree() };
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
  let shown: Awaited<ReturnType<typeof scopeTreeHere>>;
  try {
    shown = await scopeTreeHere();
  } catch (e) {
    // No team, or only part of this one.
    if (e instanceof UserError) return noTeams;
    return lockedTeamScreen(e, user, await listMyTeams());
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
