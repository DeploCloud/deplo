"use client";

import { useFormatter, useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { NewAppNoServerArt } from "@/components/art/apps";

export function NoServerState({
  isInstanceAdmin,
  adminNames,
}: {
  isInstanceAdmin: boolean;
  adminNames: string[];
}) {
  const tw = useTranslations("newApp.wizard");
  const format = useFormatter();
  return (
    <EmptyState
      graphic={<NewAppNoServerArt />}
      title={tw("noServerTitle")}
      docs="servers.add"
      description={
        isInstanceAdmin
          ? tw("noServerAdmin")
          : adminNames.length > 0
            ? tw("noServerMemberNamed", {
                names: format.list(adminNames.slice(0, 3), {
                  type: "disjunction",
                }),
              })
            : tw("noServerMember")
      }
      action={
        isInstanceAdmin && (
          <Button asChild>
            <Link href="/settings/servers">{tw("addServer")}</Link>
          </Button>
        )
      }
    />
  );
}
