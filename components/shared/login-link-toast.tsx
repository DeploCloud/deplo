"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/lib/nav";

const ERRORS = ["expired", "suspended", "busy"] as const;

/** Why a login link did not open: a message under `auth.login.link`, or null. */
export const loginLinkError = (link: string | null) =>
  ERRORS.find((e) => e === link) ?? null;

/** For whoever was already signed in: the sign-in page, which says it otherwise, is not shown to them. */
export function LoginLinkToast(): null {
  const router = useRouter();
  const t = useTranslations("auth.login.link");

  React.useEffect(() => {
    const url = new URL(window.location.href);
    const refused = loginLinkError(url.searchParams.get("link"));
    if (!refused) return;
    toast.error(t(refused));
    url.searchParams.delete("link");
    router.replace(url.pathname + url.search, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
