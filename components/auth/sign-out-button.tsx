"use client";

import { useTranslations } from "next-intl";

import { stopPushHere } from "@/components/layout/pwa";
import { Button } from "@/components/ui/button";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";

export function SignOutButton({ className }: { className?: string }) {
  const t = useTranslations("common");
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn("w-full", className)}
      onClick={async () => {
        stopPushHere();
        await gqlAction(`mutation { logout }`, {});
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the signed-out session's cached pages
        window.location.assign("/login");
      }}
    >
      {t("signOut")}
    </Button>
  );
}
