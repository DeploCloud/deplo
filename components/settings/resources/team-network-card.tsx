"use client";

import { useTranslations } from "next-intl";
import { Globe, Mail } from "lucide-react";

import type { TeamNetworkDTO } from "@/lib/data/ip-pool/pool";
import { Badge } from "@/components/ui/badge";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";

export type TeamNetworkView = TeamNetworkDTO & { hosting: boolean };

/** The team's own addresses and port 25, read-only: staff change them. */
export function TeamNetworkCard({ network }: { network: TeamNetworkView }) {
  const t = useTranslations("teams.resources.network");
  return (
    <SettingCard title={t("title")}>
      <SettingItem
        icon={Globe}
        title={t("addresses")}
        description={
          network.addresses.length ? t("addressesHint") : t("noAddresses")
        }
      >
        {network.addresses.length > 0 && (
          <ul className="space-y-1 text-sm">
            {network.addresses.map((a) => (
              <li key={a.address} className="flex flex-wrap gap-x-2">
                <span className="font-mono">{a.address}</span>
                <span className="text-muted-foreground">
                  {a.appName
                    ? t("onServerForApp", {
                        server: a.serverName,
                        app: a.appName,
                      })
                    : t("onServer", { server: a.serverName })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SettingItem>
      {network.hosting && (
        <SettingItem
          icon={Mail}
          title={t("smtp")}
          description={
            network.smtpOpen ? t("smtpOpenHint") : t("smtpClosedHint")
          }
          control={
            <Badge variant={network.smtpOpen ? "success" : "muted"}>
              {network.smtpOpen ? t("open") : t("closed")}
            </Badge>
          }
        />
      )}
    </SettingCard>
  );
}
