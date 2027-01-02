"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Globe, Mail, Network } from "lucide-react";

import type { TeamNetworkDTO } from "@/lib/data/ip-pool/pool";
import type { TeamSubnetDTO } from "@/lib/data/ip-pool/subnets";
import { UseAddressDialog } from "@/components/settings/resources/use-address-dialog";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { gqlAction } from "@/lib/graphql-client";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";

export type TeamNetworkView = TeamNetworkDTO & {
  hasOrigin: boolean;
  subnets: TeamSubnetDTO[];
};

/** The team's own addresses and port 25. Staff change them, but for the addresses of a subnet of the team's. */
export function TeamNetworkCard({
  network,
  canApps,
}: {
  network: TeamNetworkView;
  canApps: boolean;
}) {
  const t = useTranslations("teams.resources.network");
  const router = useRouter();
  return (
    <SettingCard title={t("title")}>
      <SettingItem
        icon={Globe}
        title={t("addresses")}
        description={
          network.addresses.length
            ? t("addressesHint")
            : !network.subnets.length && t("noAddresses")
        }
      >
        {network.addresses.length > 0 && (
          <ul className="space-y-1 text-sm">
            {network.addresses.map((a) => (
              <li
                key={a.address}
                className="flex flex-wrap items-center gap-x-2"
              >
                <span className="font-mono">{a.address}</span>
                <span className="text-muted-foreground">
                  {a.appName
                    ? t("onServerForApp", {
                        server: a.serverName,
                        app: a.appName,
                      })
                    : t("onServer", { server: a.serverName })}
                </span>
                {a.assignmentId && canApps && (
                  <ConfirmAction
                    trigger={
                      <Button variant="ghost" size="sm" className="ms-auto">
                        {t("leave")}
                      </Button>
                    }
                    title={t("leaveTitle", { address: a.address })}
                    description={t("leaveDescription")}
                    confirmLabel={t("leave")}
                    onConfirm={async () => {
                      const res = await gqlAction(
                        `mutation LeaveAddress($id: ID!) { leaveAddress(assignmentId: $id) }`,
                        { id: a.assignmentId },
                      );
                      router.refresh();
                      return res;
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingItem>
      {network.subnets.length > 0 && (
        <SettingItem
          icon={Network}
          title={t("subnets")}
          description={t("subnetsHint")}
        >
          <ul className="space-y-2 text-sm">
            {network.subnets.map((s) => (
              <li
                key={`${s.serverId} ${s.cidr}`}
                className="flex flex-wrap items-center gap-x-2"
              >
                <span className="font-mono">{s.cidr}</span>
                <span className="text-muted-foreground">
                  {s.size === null
                    ? t("subnetUseMany", { held: s.held, server: s.serverName })
                    : t("subnetUse", {
                        held: s.held,
                        size: s.size,
                        server: s.serverName,
                      })}
                </span>
                {canApps && s.nextFree && (
                  <UseAddressDialog subnet={s} nextFree={s.nextFree} />
                )}
              </li>
            ))}
          </ul>
        </SettingItem>
      )}
      {network.hasOrigin && (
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
