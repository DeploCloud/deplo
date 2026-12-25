"use client";

import { useTranslations } from "next-intl";
import { Globe } from "lucide-react";

import type { TeamNetworkDTO } from "@/lib/data/ip-pool/pool";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";

/** The team's own addresses, read-only: staff change them. */
export function TeamNetworkCard({ network }: { network: TeamNetworkDTO }) {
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
    </SettingCard>
  );
}
