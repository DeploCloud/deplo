"use client";

import { LoadingText } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Flag, Terminal } from "lucide-react";
import { Input } from "@/components/ui/input";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import {
  composeUpCommandPreview,
  parseComposeUpArgs,
  validateComposeUpArgs,
} from "@/lib/deploy/compose-args";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

export function ComposeArgsPanel({
  appId,
  slug,
  value: initialValue,
  usesEnvFile,
}: {
  appId: string;
  slug: string;
  value: string | null;
  usesEnvFile: boolean;
}) {
  const t = useTranslations("appSettings.composeFlags");
  const tn = useTranslations("newApp.advanced");
  const draft = useSavedDraft(initialValue ?? "", {
    anchor: "compose-flags",
    problem: validateComposeUpArgs,
    save: (value) =>
      gqlAction(
        `mutation($id: ID!, $value: String) { updateAppSettings(id: $id, input: { composeUpArgs: $value }) { id } }`,
        { id: appId, value: value.trim() || null },
      ),
  });
  const text = draft.value;

  const error = React.useMemo(() => validateComposeUpArgs(text), [text]);
  const extra = React.useMemo(() => parseComposeUpArgs(text), [text]);
  const yours = error ? "" : extra.join(" ");
  const full = composeUpCommandPreview({
    slug,
    usesEnvFile,
    extra: error ? [] : extra,
  });
  const base = yours ? full.slice(0, -yours.length) : full;

  return (
    <FeatureRow
      id="compose-flags"
      changed={draft.dirty}
      icon={Flag}
      title={tn("extraFlags")}
      info={t("info")}
      docs="compose.flags"
      description={t.rich("description", {
        code: (c) => <code className="font-mono text-[0.7rem]">{c}</code>,
      })}
    >
      <div className="mt-4 space-y-3">
        <Input
          value={text}
          onChange={(e) => draft.set(e.target.value)}
          placeholder="--wait"
          spellCheck={false}
          autoComplete="off"
          aria-label={tn("extraFlags")}
          aria-invalid={error != null}
          className="font-mono text-xs"
        />

        <div className="overflow-x-auto rounded-xl border border-border bg-surface px-3 py-2">
          <code className="flex items-baseline gap-1.5 font-mono text-[0.7rem] leading-relaxed whitespace-pre">
            <Terminal
              aria-hidden
              className="size-3 shrink-0 translate-y-px text-muted-foreground/70"
            />
            <span className="text-muted-foreground/70">
              <LoadingText>{base}</LoadingText>
            </span>
            {yours && (
              <span className="font-medium text-foreground">{yours}</span>
            )}
          </code>
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </FeatureRow>
  );
}
