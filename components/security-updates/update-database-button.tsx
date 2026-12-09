"use client";

import * as React from "react";
import { RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";

// Pulls the database's own image tag again and recreates it on that build; the data stays.
export function UpdateDatabaseButton({
  id,
  name,
}: {
  id: string;
  name: string;
}) {
  const t = useTranslations("securityUpdates");
  return (
    <ConfirmAction
      trigger={
        <Button size="sm" variant="outline">
          <RotateCw className="size-4" />
          {t("banner.update")}
        </Button>
      }
      title={t("database.title")}
      description={t.rich("database.body", {
        name,
        strong: (c) => <strong>{c}</strong>,
      })}
      consequence={t("database.consequence")}
      confirmLabel={t("banner.update")}
      variant="default"
      successMessage={t("database.updated")}
      onConfirm={() =>
        gqlAction(
          `mutation($id: ID!) { redeployDatabase(id: $id, pull: true) { id } }`,
          { id },
        )
      }
    />
  );
}
