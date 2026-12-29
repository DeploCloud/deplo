"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { ArrowUpRight, BookOpen, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";

import { BrandLogo } from "@/components/brand/brand-logo";
import { ChannelMark } from "@/components/settings/channel-brand";
import { ConfettiBurst } from "@/components/shared/confetti-burst";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { docsUrl } from "@/lib/docs";
import { useBrand } from "@/components/brand/brand-provider";
import { gqlAction } from "@/lib/graphql-client";
import { DISCORD_URL } from "@/lib/links";
import { cn } from "@/lib/utils";

const SHOW_MS = 4000;

const SEEN = /* GraphQL */ `
  mutation WelcomeSeen {
    welcomeSeen
  }
`;

export function WelcomeCelebration({
  show,
  takeoverOf = null,
  hasTwoFactor,
}: {
  show: boolean;
  takeoverOf?: string | null;
  hasTwoFactor: boolean;
}) {
  const t = useTranslations("shared.welcome");
  const locale = useLocale();
  const { docsLinks } = useBrand();
  const [armed] = React.useState(show);
  const [open, setOpen] = React.useState(show);
  const [confetti, setConfetti] = React.useState(show);

  React.useEffect(() => {
    if (!armed) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("welcome");
    url.searchParams.delete("takeover");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    void gqlAction<{ welcomeSeen: boolean }, boolean>(
      SEEN,
      {},
      (d) => d.welcomeSeen,
    );
    if (takeoverOf)
      toast.success(t("takenOver", { name: takeoverOf }), {
        duration: 10_000,
      });
    const timer = setTimeout(() => setConfetti(false), SHOW_MS);
    return () => clearTimeout(timer);
  }, [armed, takeoverOf, t]);

  if (!armed) return null;

  return (
    <>
      {confetti && <ConfettiBurst cannons count={64} className="z-[60]" />}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader className="items-center text-center">
            <BrandLogo className="mb-3 text-3xl" />
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription className="text-balance">
              {t("description")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div
              className={cn("grid gap-3", !hasTwoFactor && "sm:grid-cols-2")}
            >
              <a
                href={DISCORD_URL}
                target="_blank"
                rel="noreferrer"
                className="flex flex-col gap-2 rounded-xl border border-border p-4 transition-colors hover:bg-accent"
              >
                <ChannelMark channel="discord" />
                <span className="flex items-center gap-1 text-sm font-medium">
                  {t("discord")}
                  <ArrowUpRight className="size-3.5 text-muted-foreground" />
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("discordHint")}
                </span>
              </a>
              {!hasTwoFactor && (
                <Link
                  href="/settings/security"
                  onClick={() => setOpen(false)}
                  className="flex flex-col gap-2 rounded-xl border border-border p-4 transition-colors hover:bg-accent"
                >
                  <span className="flex size-9 items-center justify-center rounded-lg bg-muted">
                    <ShieldCheck className="size-5 text-foreground" />
                  </span>
                  <span className="text-sm font-medium">{t("twoFactor")}</span>
                  <span className="text-xs text-muted-foreground">
                    {t("twoFactorHint")}
                  </span>
                </Link>
              )}
            </div>
            {docsLinks && (
              <a
                href={docsUrl("docs.home", locale)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm transition-colors hover:bg-accent"
              >
                <BookOpen className="size-4 text-muted-foreground" />
                {t("docs")}
                <ArrowUpRight className="ml-auto size-4 text-muted-foreground" />
              </a>
            )}
          </div>
          <DialogFooter>
            <Button onClick={() => setOpen(false)}>{t("start")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
