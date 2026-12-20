"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Tabs } from "@/components/ui/tabs";
import {
  cardsSlide,
  leaveCards,
  skeletonHandoff,
  useCardsSlide,
  useServerDrawn,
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
  // The loading skeleton fades in on its own terms (useSkeletonSlide).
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
  const fromServer = useServerDrawn();
  const [handoff] = React.useState(skeletonHandoff);
  const [prev, setPrev] = React.useState(at);
  const [slide, setSlide] = React.useState<CardsSlide | undefined>(
    skeleton || fromServer ? undefined : (handoff?.slide ?? "swap"),
  );
  const [skipMs, setSkipMs] = React.useState(handoff?.skipMs ?? 0);
  if (prev.page !== at.page || prev.key !== at.key) {
    setPrev(at);
    setSlide(cardsSlide(prev, at));
    setSkipMs(0);
  }
  const { ref, still } = useCardsSlide<HTMLDivElement>(slide, active, skipMs);
  const pick = React.useRef(0);

  // The open panel slides out toward where you came from before the next one comes in.
  function selectTab(tab: string) {
    const turn = ++pick.current;
    const show = () => {
      if (turn !== pick.current) return;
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
    };
    const panel = ref.current?.querySelector<HTMLElement>(
      ':scope > [role="tabpanel"][data-state="active"]',
    );
    const to = cardsSlide(at, {
      ...at,
      key: tab,
      depth: TABS.indexOf(tab as StorageTabId),
    });
    if (still || !panel || (to !== "forward" && to !== "back")) return show();
    void leaveCards([panel], to).then(show);
  }

  return (
    <Tabs
      ref={ref}
      value={active}
      onValueChange={selectTab}
      className="space-y-3"
    >
      {children}
    </Tabs>
  );
}
