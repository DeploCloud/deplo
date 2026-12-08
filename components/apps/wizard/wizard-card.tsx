"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Loader2,
  Plus,
  Rocket,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { AnimatedHeight } from "@/components/shared/animated-height";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type StepDirection = "forward" | "back";

const OUT_MS = 160;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

// Pass `state` (from useUrlStep) to keep the step in the address instead of in memory.
export function useStepSwap<T extends string>(
  initial: T,
  state?: { step: T; setStep: (step: T) => void },
) {
  const [own, setOwn] = React.useState<T>(initial);
  const step = state ? state.step : own;
  const setStep = state ? state.setStep : setOwn;
  const [direction, setDirection] = React.useState<StepDirection>("forward");
  const [leaving, setLeaving] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  React.useEffect(() => () => clearTimeout(timer.current), []);

  const go = React.useCallback(
    (next: T, dir: StepDirection) => {
      setDirection(dir);
      if (prefersReducedMotion()) {
        setStep(next);
        return;
      }
      setLeaving(true);
      timer.current = setTimeout(() => {
        setStep(next);
        setLeaving(false);
      }, OUT_MS);
    },
    [setStep],
  );

  return { step, direction, leaving, go };
}

export function WizardStage({
  step,
  direction,
  leaving,
  children,
}: {
  step: string;
  direction: StepDirection;
  leaving: boolean;
  children: React.ReactNode;
}) {
  // The first step is already where the loading state drew it: only a step change slides.
  const [first] = React.useState(step);
  const [moved, setMoved] = React.useState(false);
  if (!moved && (step !== first || leaving)) setMoved(true);
  return (
    <AnimatedHeight className="w-full" scroll={false}>
      <div
        key={step}
        className={cn(
          moved &&
            (leaving
              ? direction === "forward"
                ? "animate-step-out-up"
                : "animate-step-out-down"
              : direction === "forward"
                ? "animate-step-in-up"
                : "animate-step-in-down"),
        )}
      >
        {children}
      </div>
    </AnimatedHeight>
  );
}

export function WizardCard({
  title,
  icon,
  description,
  meta,
  children,
  backLabel,
  onBack,
  nextLabel,
  onNext,
  nextDisabled = false,
  deploy = false,
  onCreateWithoutDeploy,
  pending = false,
}: {
  title: React.ReactNode;
  icon?: React.ReactNode;
  description?: React.ReactNode;
  meta?: React.ReactNode;
  children: React.ReactNode;
  backLabel?: string;
  onBack?: () => void;
  nextLabel?: string;
  onNext?: () => void;
  nextDisabled?: boolean;
  deploy?: boolean;
  /** The alternative on the last step: create the app, deploy it later. */
  onCreateWithoutDeploy?: () => void;
  pending?: boolean;
}) {
  const t = useTranslations("newApp");
  const tc = useTranslations("common");
  const nextButton = onNext && (
    <Button
      type="button"
      onClick={onNext}
      disabled={nextDisabled || pending}
      className={onCreateWithoutDeploy ? "rounded-none" : undefined}
    >
      <span className="grid place-items-center">
        <span
          className={cn(
            "col-start-1 row-start-1 flex items-center gap-2",
            pending && "invisible",
          )}
        >
          {deploy ? (
            <Rocket className="size-4" />
          ) : (
            <ArrowRight className="order-last size-4" />
          )}
          {nextLabel ?? t("next")}
        </span>
        {pending && (
          <Loader2 className="col-start-1 row-start-1 size-4 animate-spin" />
        )}
      </span>
    </Button>
  );

  return (
    <div className="flex max-h-[calc(100dvh-10rem)] flex-col rounded-xl border border-border bg-card shadow-sm">
      <div className="shrink-0 px-6 pt-6 pb-4">
        <div className="flex items-start gap-3">
          {icon}
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold lg:text-lg">{title}</h1>
            {description && (
              <p className="mt-1 text-sm text-muted-foreground">
                {description}
              </p>
            )}
          </div>
        </div>
        {meta && <div className="mt-3">{meta}</div>}
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pb-6">
        {children}
      </div>
      {(onBack || onNext) && (
        <div className="flex shrink-0 items-center justify-between border-t border-border px-6 py-4">
          {onBack ? (
            <Button type="button" variant="ghost" onClick={onBack}>
              <ArrowLeft className="size-4" />
              {backLabel ?? tc("back")}
            </Button>
          ) : (
            <span />
          )}
          {nextButton &&
            (onCreateWithoutDeploy ? (
              // The caret sits AFTER the action it qualifies, like every
              // split button.
              <div
                role="group"
                aria-label={t("card.actions")}
                className="inline-flex overflow-hidden rounded-lg shadow-sm"
              >
                {nextButton}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      aria-label={t("card.moreOptions")}
                      disabled={nextDisabled || pending}
                      className="rounded-none border-l border-primary-foreground/20 px-2 shadow-none"
                    >
                      <ChevronDown className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuItem onSelect={onCreateWithoutDeploy}>
                      <Plus className="size-4" />
                      {t("card.createWithoutDeploy")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : (
              nextButton
            ))}
        </div>
      )}
    </div>
  );
}
