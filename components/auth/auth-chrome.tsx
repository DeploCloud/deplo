"use client";

import * as React from "react";
import { BookOpen } from "lucide-react";
import { motion, useReducedMotionConfig } from "motion/react";
import { useLocale, useTranslations } from "next-intl";

import { BrandLogo, PoweredBy } from "@/components/brand/brand-logo";
import { BrandLinks } from "@/components/brand/brand-links";
import { useBrand } from "@/components/brand/brand-provider";
import { EASE_SHEET } from "@/components/motion/presets";
import { BLUR_IN } from "@/components/motion/stagger";
import { DiscordIcon, GitHubIcon } from "@/components/shared/brand-icons";
import { docsUrl } from "@/lib/docs";
import { DISCORD_URL, GITHUB_URL } from "@/lib/links";
import { cn } from "@/lib/utils";
import { LocaleSwitcher } from "./locale-switcher";

const INTRO_HOLD_MS = 1500;
const INTRO_OUT_MS = 550;

export type IntroPhase = "boot" | "intro" | "intro-out" | "steps";

function alreadyPlayed(key: string | undefined): boolean {
  if (!key) return false;
  try {
    return window.sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function useLogoIntro(once?: string) {
  const [phase, setPhase] = React.useState<IntroPhase>("boot");
  const reduce = useReducedMotionConfig();

  React.useEffect(() => {
    const play = !alreadyPlayed(once) && !reduce;
    const at = (ms: number, next: IntroPhase) =>
      setTimeout(() => setPhase(next), ms);
    const timers = play
      ? [
          at(0, "intro"),
          at(INTRO_HOLD_MS, "intro-out"),
          at(INTRO_HOLD_MS + INTRO_OUT_MS, "steps"),
        ]
      : [at(0, "steps")];
    return () => timers.forEach(clearTimeout);
  }, [once, reduce]);

  const markSeen = React.useCallback(() => {
    if (!once) return;
    try {
      window.sessionStorage.setItem(once, "1");
    } catch {}
  }, [once]);

  return { phase, markSeen };
}

const OUT = { duration: INTRO_OUT_MS / 1000 };

// Three blobs drifting out and back, each on its own beat so they never line up.
const BLOBS = [
  {
    at: "-start-[8%] -bottom-[58%] size-[46vw]",
    x: "12%",
    y: "-8%",
    scale: [1, 1.18],
    seconds: 16,
  },
  {
    at: "start-[26%] -bottom-[66%] size-[52vw]",
    x: "-14%",
    y: "-5%",
    scale: [1.05, 0.9],
    seconds: 21,
  },
  {
    at: "-end-[10%] -bottom-[56%] size-[44vw]",
    x: "-10%",
    y: "-11%",
    scale: [0.95, 1.2],
    seconds: 18,
  },
] as const;

export function LogoIntro({ phase }: { phase: IntroPhase }) {
  if (phase === "boot" || phase === "steps") return null;
  const leaving = phase === "intro-out";
  return (
    <>
      <motion.div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-10 h-[55vh] overflow-hidden [mask-image:linear-gradient(to_top,#000_10%,transparent_95%)]"
        initial={{ opacity: 0 }}
        animate={
          leaving
            ? { opacity: 0, transition: { ...OUT, ease: "easeIn" } }
            : { opacity: 1, transition: { duration: 0.9, ease: "easeOut" } }
        }
      >
        {BLOBS.map(({ at, x, y, scale: [rest, peak], seconds }) => (
          <motion.span
            key={at}
            className={cn(
              "absolute rounded-full bg-foreground opacity-[0.08] blur-[90px] will-change-transform",
              at,
            )}
            initial={{ scale: rest }}
            animate={{
              x: ["0%", x, "0%"],
              y: ["0%", y, "0%"],
              scale: [rest, peak, rest],
            }}
            transition={{
              duration: seconds,
              ease: "easeInOut",
              repeat: Infinity,
            }}
          />
        ))}
      </motion.div>
      <div className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center">
        <motion.div
          initial={{ opacity: 0, filter: "blur(16px)", scale: 0 }}
          animate={
            leaving
              ? {
                  opacity: 0,
                  filter: "blur(18px)",
                  scale: 1.35,
                  transition: { ...OUT, ease: EASE_SHEET },
                }
              : {
                  opacity: 1,
                  filter: "blur(0px)",
                  scale: 1,
                  transition: { duration: 0.8, ease: EASE_SHEET },
                }
          }
        >
          <BrandLogo className="text-4xl sm:text-5xl" />
        </motion.div>
      </div>
    </>
  );
}

// A product name stays as it is; null is the docs, named in the reader's language.
const LINKS = [
  { href: null, Icon: BookOpen, name: null },
  { href: GITHUB_URL, Icon: GitHubIcon, name: "GitHub" },
  { href: DISCORD_URL, Icon: DiscordIcon, name: "Discord" },
];

export function AuthChrome({ hidden = false }: { hidden?: boolean }) {
  const t = useTranslations("auth.chrome");
  const locale = useLocale();
  const brand = useBrand();
  if (hidden) return null;
  // Deplo's community links go with a brand of the instance's own; the docs follow their switch.
  const icons = LINKS.filter(({ href }) =>
    href ? !brand.whiteLabeled : brand.docsLinks,
  );
  return (
    <motion.div
      {...BLUR_IN}
      className="absolute inset-x-0 bottom-4 z-30 flex flex-col items-center gap-2 px-4 text-xs text-muted-foreground"
    >
      <div
        data-brand-spot="links"
        className="flex flex-wrap items-center justify-center gap-3"
      >
        {icons.map(({ href, Icon, name }) => {
          const label = name ?? t("documentation");
          return (
            <a
              key={label}
              href={href ?? docsUrl("docs.home", locale)}
              target="_blank"
              rel="noreferrer"
              title={label}
              aria-label={label}
              className="transition-colors hover:text-foreground"
            >
              <Icon className="size-4" />
            </a>
          );
        })}
        <BrandLinks className="transition-colors hover:text-foreground" />
        <LocaleSwitcher />
      </div>
      <PoweredBy />
    </motion.div>
  );
}
