"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ViewToggle, type ListView } from "@/components/shared/view-toggle";
import { useOverviewView } from "./overview-view";

export type AppView = ListView;

export function AppSearch({
  initialQuery,
  initialView,
  initialFolder = "",
  initialProject = "",
  initialEnv = "",
  initialNeeds = "",
  environmentSwitcher,
}: {
  initialQuery: string;
  initialView: AppView;
  initialFolder?: string;
  initialProject?: string;
  initialEnv?: string;
  // An Overview filter that rides along with the search ("security").
  initialNeeds?: string;
  environmentSwitcher?: React.ReactNode;
}) {
  const t = useTranslations("overview.search");
  const router = useRouter();
  const [q, setQ] = React.useState(initialQuery);
  // A query this box did not send came with a link (Overview, Back): the box follows it.
  const [sent, setSent] = React.useState(initialQuery);
  const [shown, setShown] = React.useState(initialQuery);
  if (initialQuery !== shown) {
    setShown(initialQuery);
    if (initialQuery !== sent.trim().toLowerCase()) setQ(initialQuery);
  }
  const { view, setView } = useOverviewView(initialView);

  const buildHref = React.useCallback(
    (nextQ: string, nextView: AppView) => {
      const params = new URLSearchParams();
      if (nextQ.trim()) params.set("q", nextQ.trim());
      else if (initialFolder) params.set("folder", initialFolder);
      else if (initialProject) {
        params.set("project", initialProject);
        if (initialEnv) params.set("env", initialEnv);
      }
      if (initialNeeds) params.set("needs", initialNeeds);
      if (nextView === "list") params.set("view", "list");
      const qs = params.toString();
      return qs ? `/?${qs}` : "/";
    },
    [initialFolder, initialProject, initialEnv, initialNeeds],
  );

  // `view` via ref: a stale closure must not clobber a view chosen mid-debounce.
  const viewRef = React.useRef(view);
  React.useEffect(() => {
    viewRef.current = view;
  }, [view]);
  const openedRef = React.useRef(false);
  React.useEffect(() => {
    const opening = !openedRef.current;
    openedRef.current = true;
    if (opening && buildHref(q, viewRef.current) === `/${location.search}`)
      return;
    const id = setTimeout(() => {
      setSent(q);
      router.replace(buildHref(q, viewRef.current));
    }, 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  function selectView(next: AppView) {
    setView(next);
    setSent(q);
    router.replace(buildHref(q, next));
  }

  return (
    <div className="flex items-center gap-2">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("placeholder")}
          className="h-9 pl-9"
        />
      </div>
      {environmentSwitcher}
      <ViewToggle view={view} onView={selectView} className="hidden sm:flex" />
    </div>
  );
}
