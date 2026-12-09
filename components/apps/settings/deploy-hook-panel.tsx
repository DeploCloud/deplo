"use client";

import { Bone } from "@/components/ui/skeleton";
import { useSettingsLoading } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { toast } from "sonner";
import { RefreshCw, ShieldCheck, Webhook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { RevealChip } from "@/components/shared/reveal-chip";
import { CommandLine } from "@/components/shared/code-block";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";

export function DeployHookPanel({
  appId,
  enabled: initialEnabled,
  maskedUrl,
}: {
  appId: string;
  enabled: boolean;
  maskedUrl: string;
}) {
  const t = useTranslations("appSettings.deployHook");
  const tp = useTranslations("permissions.caps");
  const loading = useSettingsLoading();
  const draft = useSavedDraft(initialEnabled, {
    anchor: "deploy-hook",
    save: (value) =>
      gqlAction(
        `mutation($id: ID!, $value: Boolean!) { updateAppSettings(id: $id, input: { deployHookEnabled: $value }) { id } }`,
        { id: appId, value },
      ),
  });
  const [url, setUrl] = React.useState<string | null>(null);
  const [revealed, setRevealed] = React.useState(false);
  const [pending, setPending] = React.useState(false);

  const resolve = React.useCallback(async () => {
    if (url !== null) return url;
    setPending(true);
    const res = await gqlAction<{ revealAppDeployHook: string }, string>(
      `mutation($id: ID!) { revealAppDeployHook(id: $id) }`,
      { id: appId },
      (d) => d.revealAppDeployHook,
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return null;
    }
    setUrl(res.data ?? null);
    return res.data ?? null;
  }, [appId, url]);

  async function rotate() {
    const res = await gqlAction<{ rotateAppDeployHook: string }, string>(
      `mutation($id: ID!) { rotateAppDeployHook(id: $id) }`,
      { id: appId },
      (d) => d.rotateAppDeployHook,
    );
    if (res.ok) {
      setUrl(res.data ?? null);
      setRevealed(true);
    }
    return res;
  }

  return (
    <FeatureRow
      id="deploy-hook"
      changed={draft.dirty}
      icon={Webhook}
      title={t("title")}
      info={t("info")}
      docs="releases.deployHook"
      description={t("description")}
      control={
        <Switch
          checked={draft.value}
          onCheckedChange={draft.set}
          aria-label={t("title")}
        />
      }
    >
      <div className="mt-4 space-y-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <Bone box loading={loading} className="min-w-0 flex-1">
            <RevealChip
              className="min-w-0 flex-1"
              placeholder={maskedUrl}
              placeholderClassName="text-muted-foreground/70"
              value={url}
              revealed={revealed}
              pending={pending}
              onToggle={() => {
                if (revealed) {
                  setRevealed(false);
                  return;
                }
                void resolve().then((v) => {
                  if (v !== null) setRevealed(true);
                });
              }}
              onCopy={resolve}
              copyLabel={t("copy")}
              labels={{
                reveal: t("reveal"),
                hide: t("hide"),
              }}
            />
          </Bone>
          <ConfirmAction
            title={t("rotateTitle")}
            description={t("rotateDescription")}
            consequence={t("rotateConsequence")}
            confirmLabel={t("rotateConfirm")}
            successMessage={t("rotated")}
            onConfirm={rotate}
            trigger={
              <Button
                variant="outline"
                size="icon-sm"
                className="size-7 shrink-0"
                aria-label={t("rotate")}
                title={t("rotate")}
              >
                <RefreshCw className="size-3.5" />
              </Button>
            }
          />
        </div>

        {revealed && url && (
          <CommandLine
            command={`curl -X POST -H "Authorization: Bearer deplo_your_token" ${url}`}
          />
        )}

        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" />
          <span>
            {t.rich("tokenHint", {
              permission: tp("deploy_apps.label"),
              strong: (c) => <strong>{c}</strong>,
              link: (c) => (
                <Link
                  href="/settings/tokens"
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  {c}
                </Link>
              ),
            })}
          </span>
        </p>
      </div>
    </FeatureRow>
  );
}
