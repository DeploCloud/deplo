"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/lib/nav";

const ERRORS = ["expired", "suspended", "busy"] as const;

/** Why a login link did not open: a message under `auth.login.link`, or null. */
export const loginLinkError = (link: string | null) =>
  ERRORS.find((e) => e === link) ?? null;

/** What a login link did in a browser somebody was already signed in to: it was refused, or they are someone else now. */
export function LoginLinkToast({
  user,
}: {
  user: { name: string; email: string };
}): null {
  const router = useRouter();
  const t = useTranslations("auth.login.link");

  React.useEffect(() => {
    const url = new URL(window.location.href);
    const link = url.searchParams.get("link");
    const refused = loginLinkError(link);
    if (refused) toast.error(t(refused));
    else if (link === "switched")
      toast.info(t("switched", { name: user.name }), {
        description: user.email,
        duration: 10_000,
      });
    else return;
    url.searchParams.delete("link");
    router.replace(url.pathname + url.search, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
