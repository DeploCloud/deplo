import { ServerCrash } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Strip } from "@/components/deplo-move/frozen-banner";
import { unusableServers } from "@/lib/data/servers/agent-rollout";
import { unusableAgentsMessage } from "./agent-update-text";

// Instance admins only: the servers this Deplo refuses until their server agent updates, connects or is reinstalled.
export async function UnusableAgentsBanner() {
  const servers = await unusableServers();
  if (servers.length === 0) return null;
  const t = await getTranslations("servers.agentUpdate");
  // An update is followed on the Updates tab; anything else starts on the server's own page.
  const updating = servers.some((s) => s.reach === "updatable");
  const [href, label] = updating
    ? ["/settings/platform?tab=updates", t("banner.openUpdates")]
    : servers.length === 1
      ? [`/settings/servers/${servers[0].id}`, t("banner.openServer")]
      : ["/settings/servers", t("banner.openServers")];
  return (
    <Strip
      icon={ServerCrash}
      message={unusableAgentsMessage(t, servers)}
      progressHref={href}
      linkLabel={label}
    />
  );
}
