"use client";

import * as React from "react";
import { CheckCircle2, RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { DisabledTip } from "@/components/ui/tooltip";
import { useCooldown } from "@/components/shared/live-state";
import { DocsLink } from "@/components/ui/docs-link";
import {
  type Hero,
  type HeroTone,
} from "@/components/settings/updates/deplo-updates-state";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { PILL } from "./deplo-updates-tab";

const HERO_ICON: Record<HeroTone, React.ReactNode> = {
  ok: <CheckCircle2 className="size-4.5 shrink-0" />,
  new: null,
  busy: <Spinner className="size-4.5 shrink-0" />,
  warn: <TriangleAlert className="size-4.5 shrink-0" />,
};

export function HeroText({ hero, tip }: { hero: Hero; tip?: React.ReactNode }) {
  return (
    <>
      <p className="flex items-center gap-2 text-sm font-medium text-foreground/80">
        {HERO_ICON[hero.tone]}
        {hero.label}
        {tip}
      </p>
      <h2
        className={cn(
          "mt-2.5 font-semibold text-balance",
          !hero.named
            ? "text-3xl tracking-tight @4xl:text-4xl"
            : hero.title.length > 12
              ? "text-4xl tracking-tighter @4xl:text-5xl"
              : "text-5xl tracking-tighter @4xl:text-6xl",
        )}
      >
        {hero.title}
      </h2>
      {hero.line && (
        <p
          className="mt-3 max-w-96 text-base text-balance break-words"
          aria-live="polite"
        >
          {hero.line}
          {hero.docs && (
            <>
              {" "}
              <DocsLink topic={hero.docs} />
            </>
          )}
        </p>
      )}
    </>
  );
}

// GitHub answers Deplo a limited number of times an hour: a check is a minute apart, or waits for its reset.
export function TryAgainButton({
  checking,
  retryAt,
  onClick,
}: {
  checking: boolean;
  retryAt: string | null;
  onClick: () => void;
}) {
  const t = useTranslations("platform.updates");
  const tc = useTranslations("common");
  const wait = useCooldown(retryAt);
  return (
    <DisabledTip content={!checking && wait && t("tryAgainIn", { time: wait })}>
      <Button
        type="button"
        className={PILL}
        onClick={onClick}
        disabled={checking || wait !== null}
      >
        <Spinner icon={RefreshCw} spinning={checking} className="size-4" />
        {checking ? t("checking") : tc("tryAgain")}
      </Button>
    </DisabledTip>
  );
}
