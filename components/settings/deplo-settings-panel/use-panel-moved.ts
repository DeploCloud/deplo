"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

/** Says where the panel went, and stays up with the way there: this tab's own address may answer no more. */
export function usePanelMoved() {
  const t = useTranslations("platform.address");
  const tt = useTranslations("platform.tunnel");
  return (url: string) => {
    const { host } = new URL(url);
    if (window.location.host === host) {
      toast.success(tt("moved", { url }));
      return;
    }
    toast.success(t("moved", { host }), {
      description: t("movedHint"),
      duration: Infinity,
      action: {
        label: t("openMoved"),
        onClick: () => window.location.assign(url),
      },
    });
  };
}
