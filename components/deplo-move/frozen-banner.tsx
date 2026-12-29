import { CalendarClock, CirclePause, Copy } from "lucide-react";
import type { ElementType, ReactNode } from "react";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

import Link from "@/components/ui/link";
import { moveBanner } from "@/lib/data/deplo-move/target-status";
import { TurnOnSchedules } from "./turn-on-schedules";

// A slim strip under the top bar while something instance-wide needs saying.
export function Strip({
  message,
  progressHref,
  linkLabel,
  icon: Icon = CirclePause,
  action,
}: {
  message: string;
  progressHref: string | null;
  linkLabel?: string;
  icon?: ElementType;
  action?: ReactNode;
}) {
  const t = useTranslations("move.banner");
  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b border-warning/40 bg-warning-wash px-4 py-2 text-sm text-warning sm:px-6 lg:px-8"
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 text-balance">{message}</span>
        {progressHref && (
          <Link
            href={progressHref}
            className="font-medium underline underline-offset-2 hover:no-underline"
          >
            {linkLabel ?? t("showProgress")}
          </Link>
        )}
        {action}
      </div>
    </div>
  );
}

function hostOf(url: string, fallback: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url || fallback;
  }
}

// Every banner a move puts on this Deplo, for anyone signed in; only an instance admin gets the links.
export async function MoveBanner() {
  const b = await moveBanner();
  if (!b) return null;
  const t = await getTranslations("move.banner");
  const from = hostOf(b.peerUrl, t("theOldDeplo"));
  const phase =
    b.phase === "copying"
      ? {
          icon: CirclePause,
          message: t("copying", { from }),
        }
      : b.phase === "deploying"
        ? {
            icon: Copy,
            message: t("deploying", { from }),
          }
        : b.phase === "stopped"
          ? {
              icon: CirclePause,
              message: t("stopped", { from }),
            }
          : null;
  return (
    <>
      {phase && (
        <Strip
          icon={phase.icon}
          message={phase.message}
          progressHref={b.progressPath}
        />
      )}
      {b.schedulesPaused && (
        <Strip
          icon={CalendarClock}
          message={t("schedulesPaused")}
          progressHref={null}
          action={b.canResumeSchedules ? <TurnOnSchedules /> : null}
        />
      )}
    </>
  );
}
