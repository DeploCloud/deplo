"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";

const RESULTS = ["connected", "error", "state_error"] as const;

export function GitConnectToast(): null {
  const router = useRouter();
  const t = useTranslations("integrations.git.callback");

  React.useEffect(() => {
    const url = new URL(window.location.href);
    const result = RESULTS.find((r) => r === url.searchParams.get("git"));
    if (!result) return;
    (result === "connected" ? toast.success : toast.error)(t(result));
    url.searchParams.delete("git");
    router.replace(url.pathname + url.search, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
