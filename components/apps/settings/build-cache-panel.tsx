"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Eraser, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

export function BuildCachePanel({
  appId,
  buildCache,
  clearPending,
}: {
  appId: string;
  buildCache: boolean;
  clearPending: boolean;
}) {
  const t = useTranslations("appSettings.buildCache");
  const router = useRouter();
  const draft = useSavedDraft(buildCache, {
    anchor: "build-cache",
    save: (value) =>
      gqlAction(
        `mutation($id: ID!, $value: Boolean!) { updateAppBuild(id: $id, build: { buildCache: $value }) { id } }`,
        { id: appId, value },
      ),
  });
  const enabled = draft.saved;
  const [pending, setPending] = React.useState(clearPending);
  // A deploy uses the clear up, so what the server says next wins.
  const [server, setServer] = React.useState(clearPending);
  if (clearPending !== server) {
    setServer(clearPending);
    setPending(clearPending);
  }
  const [saving, startTransition] = React.useTransition();

  function clear() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!) { clearAppBuildCache(id: $id) { id } }`,
        { id: appId },
      );
      if (res.ok) {
        setPending(true);
        toast.success(t("clearedToast"));
        router.refresh();
      } else toast.error(res.error);
    });
  }

  return (
    <FeatureRow
      id="build-cache"
      changed={draft.dirty}
      icon={Layers}
      title={t("title")}
      info={t("info")}
      docs="build.cache"
      description={t(pending ? "pendingDescription" : "description")}
      control={
        <>
          <SimpleTooltip
            content={t(!enabled ? "offTip" : pending ? "armedTip" : "clearTip")}
          >
            <span className="inline-flex">
              <Button
                size="sm"
                variant="outline"
                onClick={clear}
                disabled={saving || !enabled || pending}
              >
                <Eraser className="size-4" />
                {pending ? t("cleared") : t("clear")}
              </Button>
            </span>
          </SimpleTooltip>
          <Switch
            checked={draft.value}
            onCheckedChange={draft.set}
            aria-label={t("title")}
          />
        </>
      }
    />
  );
}
