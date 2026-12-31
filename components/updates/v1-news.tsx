"use client";

import * as React from "react";
import { LayoutTemplate, Plug, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { gqlAction } from "@/lib/graphql-client";

const CARDS = [
  { key: "apps", Icon: RefreshCw },
  { key: "store", Icon: LayoutTemplate },
  { key: "api", Icon: Plug },
] as const;

/** Shown once to whoever was on this instance before 1.0 (lib/data/updates/v1-news.ts). */
export function V1News() {
  const t = useTranslations("platform.v1News");
  const [open, setOpen] = React.useState(true);
  const close = () => {
    setOpen(false);
    void gqlAction(/* GraphQL */ `
      mutation MarkV1NewsSeen {
        markV1NewsSeen
      }
    `);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        hideClose
        className="overflow-hidden border-0 bg-[#b7b8f3] p-0 max-md:bg-[#b7b8f3] max-md:pt-0 md:w-[calc(100%-3rem)] md:max-w-[1080px] md:rounded-[32px] dark:bg-[#050a13] dark:max-md:bg-[#050a13]"
      >
        <div className="update-ground relative isolate grid gap-7 overflow-hidden rounded-[inherit] px-5 pt-12 pb-6 text-[#0e1014] md:min-h-[540px] md:grid-cols-[minmax(0,1fr)_340px] md:gap-10 md:p-11 md:ps-12 lg:grid-cols-[minmax(0,1fr)_424px] dark:bg-[url(/announcements/v1-phone.webp)]! dark:bg-cover dark:bg-bottom dark:text-white dark:md:bg-[url(/announcements/v1.webp)]! dark:md:bg-right">
          <span
            aria-hidden
            className="absolute start-0 -bottom-24 -z-10 text-[540px] leading-none font-semibold tracking-[-0.045em] text-white/45 select-none md:start-[362px] md:top-[-41px] md:bottom-auto md:text-[745px] dark:hidden"
          >
            1.0
          </span>
          <div className="flex flex-col items-start">
            <DialogTitle className="text-[44px] leading-[0.98] tracking-[-0.05em] text-balance lg:max-w-[400px] lg:text-[76px]">
              {t("title")}
            </DialogTitle>
            <DialogDescription className="mt-4 max-w-75 text-base leading-relaxed text-inherit md:mt-6 md:text-lg">
              {t("description")}
            </DialogDescription>
            <Actions className="mt-auto pt-8 max-md:hidden" onClose={close} />
          </div>
          <ul className="flex flex-col gap-3">
            {CARDS.map(({ key, Icon }, i) => (
              <li
                key={key}
                // The scene, already blurred, held still behind each card: backdrop-filter let a sharp ghost through.
                style={{ "--i": i } as React.CSSProperties}
                className="flex flex-1 items-center gap-4 rounded-3xl bg-background/50 bg-size-[430px_760px] bg-position-[center_top_calc(-220px-var(--i)*112px)] px-5 py-4 backdrop-blur-2xl md:gap-5 md:bg-size-[1080px_540px] md:bg-position-[right_-44px_top_calc(-44px-var(--i)*155px)] md:px-6 dark:bg-transparent dark:bg-[url(/announcements/v1-phone-glass.webp)] dark:backdrop-blur-none dark:md:bg-[url(/announcements/v1-glass.webp)]"
              >
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[#0e1014] text-white md:size-12 dark:bg-white dark:text-[#0e1014]">
                  <Icon className="size-5" />
                </span>
                <div>
                  <p className="text-lg leading-snug font-semibold tracking-tight md:text-xl">
                    {t(`${key}.title`)}
                  </p>
                  <p className="mt-1 text-sm leading-normal text-balance md:text-[15px]">
                    {t(`${key}.body`)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <Actions className="md:hidden [&>*]:flex-1" onClose={close} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Actions({
  className,
  onClose,
}: {
  className: string;
  onClose: () => void;
}) {
  const t = useTranslations("platform.v1News");
  const common = useTranslations("common");
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      <Button
        asChild
        className="h-11 rounded-full bg-[#0e1014] px-5 text-base text-white hover:bg-[#262a33] dark:bg-white dark:text-black dark:hover:bg-[#e6e6ea]"
      >
        <a
          href="https://deplo.build/changelog"
          target="_blank"
          rel="noreferrer"
          onClick={onClose}
        >
          {t("seeNew")}
        </a>
      </Button>
      <Button
        onClick={onClose}
        className="h-11 rounded-full bg-white px-5 text-base text-black hover:bg-[#e6e6ea] dark:bg-black dark:text-white dark:hover:bg-[#1d2230]"
      >
        {common("close")}
      </Button>
    </div>
  );
}
