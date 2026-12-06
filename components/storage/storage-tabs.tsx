"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Tabs } from "@/components/ui/tabs";
import {
  cardsSlide,
  skeletonHandoff,
  type CardsSlide,
} from "@/components/shared/cards-slide";
import { usePathname } from "@/lib/nav";

const TABS = ["databases", "destinations", "backups"] as const;
export type StorageTabId = (typeof TABS)[number];

export function StorageTabs({
  defaultTab,
  skeleton,
  children,
}: {
  defaultTab: StorageTabId;
  // The loading skeleton grows in on its own terms (useSkeletonSlide).
  skeleton?: boolean;
  children: React.ReactNode;
}) {
  const params = useSearchParams();
  const requested = params.get("tab");
  const active: StorageTabId = (TABS as readonly string[]).includes(
    requested ?? "",
  )
    ? (requested as StorageTabId)
    : defaultTab;

  const at = {
    page: usePathname(),
    key: active,
    depth: TABS.indexOf(active),
  };
  const [prev, setPrev] = React.useState(at);
  const [slide, setSlide] = React.useState<CardsSlide | undefined>(
    skeleton ? undefined : "swap",
  );
  const [handoff, setHandoff] = React.useState(skeletonHandoff);
  if (prev.page !== at.page || prev.key !== at.key) {
    setPrev(at);
    setSlide(cardsSlide(prev, at));
    setHandoff(undefined);
  }

  function selectTab(tab: string) {
    const next = new URLSearchParams(params.toString());
    next.delete("new");
    if (tab === "databases") next.delete("tab");
    else next.set("tab", tab);
    const s = next.toString();
    window.history.replaceState(
      null,
      "",
      s ? `?${s}` : window.location.pathname,
    );
  }

  return (
    <Tabs
      value={active}
      onValueChange={selectTab}
      data-cards={slide}
      style={handoff}
      className="space-y-3"
    >
      {children}
    </Tabs>
  );
}
