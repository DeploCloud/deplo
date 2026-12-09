"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

const RETAKE = /* GraphQL */ `
  mutation RetakeScreenshot($id: ID!) {
    retakeDeploymentScreenshot(deploymentId: $id) {
      id
      screenshotAt
    }
  }
`;

// https://deplo.build/docs/guides/configure/build-settings#deployment-screenshots
export function DeploymentCover({
  deploymentId,
  href,
  lightUrl,
  darkUrl,
  canRetake,
}: {
  deploymentId: string;
  href: string;
  lightUrl: string;
  darkUrl: string | null;
  canRetake: boolean;
}) {
  const t = useTranslations("deployments.cover");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const site = href.replace(/^https?:\/\//, "");

  function retake() {
    startTransition(async () => {
      const res = await gqlAction(RETAKE, { id: deploymentId });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(t("retaken"));
      router.refresh();
    });
  }

  const img = "aspect-[8/5] w-full object-cover object-top";
  return (
    <div className="group relative self-start">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="block overflow-hidden rounded-lg border border-border bg-surface outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={lightUrl}
          alt={t("alt", { site })}
          width={960}
          height={600}
          loading="lazy"
          draggable={false}
          className={cn(img, darkUrl && "dark:hidden")}
        />
        {darkUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={darkUrl}
            alt={t("alt", { site })}
            width={960}
            height={600}
            loading="lazy"
            draggable={false}
            className={cn(img, "hidden dark:block")}
          />
        )}
      </a>
      {canRetake && (
        <Tooltip delayDuration={400}>
          <TooltipTrigger asChild>
            <Button
              size="icon-sm"
              variant="secondary"
              aria-label={t("retake")}
              disabled={pending}
              onClick={retake}
              className={cn(
                "absolute top-2 right-2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
                pending && "opacity-100",
              )}
            >
              <Spinner icon={RefreshCw} spinning={pending} className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("retake")}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

// Without a picture the layout is exactly what it was before screenshots existed.
export function WithCover({
  cover,
  children,
}: {
  cover: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!cover) return children;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      {cover}
      {children}
    </div>
  );
}
