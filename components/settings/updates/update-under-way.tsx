"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useNow } from "@/components/shared/live-state";
import { type RunningUpdate } from "@/components/layout/update-state";
import { Progress } from "@/components/ui/progress";
import {
  type Hero,
  updateProgress,
} from "@/components/settings/updates/deplo-updates-state";
import { UpdateHero } from "@/components/settings/updates/update-hero";
import { STEP_SECONDS } from "./deplo-updates-tab";
import { HeroText } from "./update-hero-text";

// The same hero while Deplo updates itself: how far it is, what it is doing and how long is left.
export function UpdateUnderWay({
  run,
  hero,
}: {
  run: RunningUpdate;
  hero: Hero;
}) {
  const t = useTranslations("platform.updates");
  const format = useFormatter();
  const { percent, secondsLeft } = updateProgress(run, useNow());
  // Counted down in tens: a guess to the second would only jump about.
  const left = Math.ceil(secondsLeft / STEP_SECONDS) * STEP_SECONDS;
  return (
    <UpdateHero mark={hero.mark} rise={percent / 100}>
      <HeroText hero={hero} />
      <div className="mt-auto max-w-100 pt-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 text-sm tabular-nums">
          <span className="font-medium">
            {format.number(percent / 100, { style: "percent" })}
          </span>
          <span>
            {left > 60
              ? t("minutesLeft", { count: Math.round(left / 60) })
              : t("secondsLeft", { count: left })}
          </span>
        </div>
        <Progress
          value={percent}
          working
          aria-label={hero.label}
          className="h-1.5 bg-[color-mix(in_srgb,var(--foreground)_18%,transparent)]"
        />
      </div>
    </UpdateHero>
  );
}
