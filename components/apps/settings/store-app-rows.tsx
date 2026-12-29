"use client";

import { useTranslations } from "next-intl";
import { CircleArrowUp, SlidersHorizontal } from "lucide-react";

import { useAppReadOnly } from "@/components/apps/app-capabilities";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import { gqlAction } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";

const CUSTOMIZE = /* GraphQL */ `
  mutation ($appId: ID!) {
    customizeStoreApp(appId: $appId) {
      id
    }
  }
`;

const MANAGE = /* GraphQL */ `
  mutation ($appId: ID!) {
    manageStoreApp(appId: $appId) {
      id
    }
  }
`;

const strong = (c: React.ReactNode) => <strong>{c}</strong>;

function useMoveTo(appId: string, mutation: string, href: string) {
  const router = useRouter();
  return async () => {
    const res = await gqlAction(mutation, { appId });
    if (res.ok) {
      router.push(href);
      router.refresh();
    }
    return res;
  };
}

/** Takes an App out of the App Store's hands. */
export function CustomizeRow({
  appId,
  slug,
  updating,
}: {
  appId: string;
  slug: string;
  updating: boolean;
}) {
  const t = useTranslations("appSettings.updates.customize");
  const customize = useMoveTo(
    appId,
    CUSTOMIZE,
    `/apps/${slug}/settings/deployments`,
  );
  if (useAppReadOnly()) return null;
  return (
    <FeatureRow
      id="customize"
      icon={SlidersHorizontal}
      title={t("action")}
      description={
        <>
          {t("description")} <DocsLink topic="store.customize" />
        </>
      }
      control={
        <ConfirmAction
          trigger={
            <Button size="sm" variant="outline" disabled={updating}>
              {t("action")}
            </Button>
          }
          variant="default"
          title={t("title")}
          description={t.rich("body", { strong })}
          consequence={t("cost")}
          confirmLabel={t("action")}
          successMessage={t("done")}
          onConfirm={customize}
        />
      }
    />
  );
}

/** Offered to an App that still runs what the App Store shipped. */
export function KeepUpdatedRow({
  appId,
  slug,
  version,
}: {
  appId: string;
  slug: string;
  version: string;
}) {
  const t = useTranslations("appSettings.updates.manage");
  const manage = useMoveTo(appId, MANAGE, `/apps/${slug}/settings/updates`);
  if (useAppReadOnly()) return null;
  return (
    <FeatureRow
      id="keep-updated"
      icon={CircleArrowUp}
      title={t("title")}
      description={t("description", { version })}
      control={
        <ConfirmAction
          trigger={
            <Button size="sm" variant="outline">
              {t("action")}
            </Button>
          }
          variant="default"
          title={t("confirm")}
          description={t.rich("body", { strong })}
          confirmLabel={t("action")}
          successMessage={t("done")}
          onConfirm={manage}
        />
      }
    />
  );
}
