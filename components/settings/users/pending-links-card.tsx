"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { RegistrationLinkRow } from "@/components/settings/users/registration-link-row";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import type { RegistrationLinkDTO } from "@/lib/data/members/registration-links";

export function PendingLinksCard({
  pendingLinks,
  remove,
  restore,
}: {
  pendingLinks: RegistrationLinkDTO[];
  remove: (id: string) => void;
  restore: (id: string) => void;
}) {
  const t = useTranslations("members.users");
  const router = useRouter();
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("pendingLinks")}
          <InfoTip
            content={t("pendingLinksInfo")}
            docs="team.registrationLink"
          />
        </CardTitle>
        {pendingLinks.length > 1 && (
          <ConfirmAction
            trigger={
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
              >
                {t("revokeAll")}
              </Button>
            }
            title={t("revokeAllTitle")}
            description={t.rich("revokeAllDescription", {
              strong: (c) => <strong>{c}</strong>,
            })}
            consequence={t("revokeAllConsequence", {
              count: pendingLinks.length,
            })}
            confirmLabel={t("revokeAll")}
            successMessage={t("revoked")}
            optimistic
            onConfirm={async () => {
              const ids = pendingLinks.map((l) => l.id);
              ids.forEach(remove);
              const res = await gqlAction(
                `mutation { revokeAllRegistrationLinks }`,
              );
              if (!res.ok) ids.forEach(restore);
              router.refresh();
              return res;
            }}
          />
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {pendingLinks.map((l) => (
          <RegistrationLinkRow
            key={l.id}
            link={l}
            onRemoved={() => remove(l.id)}
            onRestored={() => restore(l.id)}
          />
        ))}
      </CardContent>
    </Card>
  );
}
