"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

/** The sidebar's own word that 1.0 is out, until it is closed or read. */
export function V1Card({ onDismiss }: { onDismiss: () => void }) {
  const t = useTranslations("platform.v1News");
  const common = useTranslations("common");
  return (
    <div className="relative isolate overflow-hidden rounded-xl p-3 text-[#0e1014] dark:text-white">
      <div
        aria-hidden
        className="update-ground absolute inset-0 -z-10 overflow-hidden rounded-[inherit] opacity-50 dark:bg-[#050a13] dark:bg-[url(/announcements/v1-card.webp)]! dark:bg-size-[max(320px,100%)_auto] dark:bg-bottom-left dark:bg-no-repeat"
      >
        <span className="absolute start-1.5 -bottom-12 text-[180px] leading-none font-semibold tracking-[-0.045em] text-white/50 select-none dark:hidden">
          1.0
        </span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={common("dismiss")}
        className="absolute end-2.5 top-2.5 z-10 cursor-pointer"
      >
        <X className="size-3.5" />
      </button>
      <p className="pe-6 text-base leading-tight font-semibold tracking-tight">
        {t("title")}
      </p>
      <p className="mt-1 text-xs text-balance">{t("description")}</p>
      <Button
        asChild
        size="sm"
        className="mt-14 w-full bg-[#0e1014] text-white hover:bg-[#262a33] dark:bg-white dark:text-black dark:hover:bg-[#e6e6ea]"
      >
        <a
          href="https://deplo.build/changelog"
          target="_blank"
          rel="noreferrer"
          onClick={onDismiss}
        >
          {t("seeNew")}
        </a>
      </Button>
    </div>
  );
}
