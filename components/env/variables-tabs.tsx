"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";

const LEGACY: Record<string, string> = {
  service: "app",
  environments: "app",
  team: "app",
  instance: "shared",
};

export function VariablesTabs({
  all,
  shared,
}: {
  all: React.ReactNode;
  // `false` for a member who does not reach the whole team: no Shared tab.
  shared: React.ReactNode;
}) {
  const t = useTranslations("env");
  const params = useSearchParams();
  const raw = params.get("tab");
  const requested = raw ? (LEGACY[raw] ?? raw) : "app";
  const active = requested === "shared" ? "shared" : "app";

  function selectTab(tab: string) {
    const next = new URLSearchParams(params.toString());
    if (tab === "app") next.delete("tab");
    else next.set("tab", tab);
    const s = next.toString();
    window.history.replaceState(
      null,
      "",
      s ? `?${s}` : window.location.pathname,
    );
  }

  if (shared === false) return <div className="space-y-4">{all}</div>;

  return (
    <Tabs value={active} onValueChange={selectTab}>
      <UnderlineTabsList>
        <UnderlineTabsTrigger value="app">{t("page.all")}</UnderlineTabsTrigger>
        <UnderlineTabsTrigger value="shared">
          {t("fields.shared")}
        </UnderlineTabsTrigger>
      </UnderlineTabsList>

      <TabsContent value="app" className="space-y-4">
        {all}
      </TabsContent>
      <TabsContent value="shared">{shared}</TabsContent>
    </Tabs>
  );
}
