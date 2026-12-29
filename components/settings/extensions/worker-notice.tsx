"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WarningNotice } from "@/components/shared/warning-notice";
import type { WorkerHealth } from "@/lib/extensions/breaker";
import type { ActionResult } from "@/lib/result";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";

/** Turns a paused extension back on now, instead of at its next retry. */
export const resumeExtension = (id: string) =>
  gqlAction(
    `mutation ResumeExtension($id: ID!) { resumeExtension(id: $id) { id } }`,
    { id },
  );

/** The last failure, and while paused the way back: on its own at `pausedUntil`, or now with `onResume`. */
export function WorkerNotice({
  name,
  worker: w,
  brief = false,
  onResume,
}: {
  name: string;
  worker: WorkerHealth;
  // Without what it said when it failed.
  brief?: boolean;
  onResume?: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.extensions.worker");
  const f = useFormats();
  const [resuming, startResuming] = React.useTransition();
  if (w.state === "running" || !w.lastError) return null;
  const paused = w.state === "paused";
  const resume = () =>
    startResuming(async () => {
      const res = await onResume!();
      if (res.ok) toast.success(t("resumed", { name }));
      else toast.error(res.error);
    });
  return (
    <WarningNotice
      tone={paused ? "warning" : "destructive"}
      title={
        <span className="text-balance" suppressHydrationWarning>
          {paused
            ? t("pausedTitle")
            : t("errorTitle", { when: f.timeAgo(w.lastErrorAt ?? "") })}
        </span>
      }
      actions={
        paused &&
        onResume && (
          <Button
            variant="outline"
            size="sm"
            onClick={resume}
            disabled={resuming}
          >
            {resuming && <Spinner className="size-4" />}
            {t("resume")}
          </Button>
        )
      }
    >
      {!brief && (
        <span
          className="line-clamp-3 font-mono text-xs break-words"
          title={w.lastError}
        >
          {w.lastError}
        </span>
      )}
      {paused && w.pausedUntil && (
        <span className="mt-1 block text-balance" suppressHydrationWarning>
          {t("retry", { when: f.timeAgo(w.pausedUntil) })}
        </span>
      )}
    </WarningNotice>
  );
}
