"use client";

import { useFlatPathname, useSearchParams } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { SaveBar } from "@/components/shared/save-bar/save-bar";

const FULL_BLEED = [
  /^\/logs\/?$/,
  /^\/apps\/[^/]+\/logs\/?$/,
  /^\/storage\/databases\/[^/]+\/logs\/?$/,
  /^\/apps\/[^/]+\/console\/?$/,
  /^\/storage\/databases\/[^/]+\/console\/?$/,
];

const DOTTED = [
  /^\/$/,
  /^\/apps\/?$/,
  /^\/storage\/?$/,
  /^\/settings\/servers\/?$/,
];

// Inside a cluster the servers are a table, not cards to drag.
export function isDottedRoute(pathname: string, search = ""): boolean {
  if (/^\/settings\/servers\/?$/.test(pathname))
    return !new URLSearchParams(search).has("cluster");
  return DOTTED.some((re) => re.test(pathname));
}

export function useFullBleedRoute(): boolean {
  const pathname = useFlatPathname();
  return FULL_BLEED.some((re) => re.test(pathname));
}

export function ShellFrame({
  sidebar,
  header,
  contentKey,
  banner,
  children,
}: {
  sidebar: React.ReactNode;
  header: React.ReactNode;
  contentKey: string;
  banner?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = useFlatPathname();
  const search = useSearchParams();
  const full = useFullBleedRoute();
  const dotted = !full && isDottedRoute(pathname, search.toString());

  return (
    <div
      className={cn(
        "flex w-full",
        full ? "h-dvh overflow-hidden" : "min-h-screen",
      )}
    >
      {sidebar}
      <div className="flex min-w-0 flex-1 flex-col">
        {header}
        {banner}
        <main
          data-selection-region=""
          className={cn(
            // Below md the floating tab bar covers the bottom, so nothing may end under it.
            full
              ? "flex min-h-0 flex-1 flex-col overflow-hidden max-md:pb-[calc(max(12px,env(safe-area-inset-bottom))+76px)]"
              : "flex-1 px-4 py-6 max-md:pb-[calc(max(12px,env(safe-area-inset-bottom))+100px)] sm:px-6 lg:px-8",
            dotted && "deplo-grid-bg",
          )}
        >
          <div
            key={contentKey}
            className={cn(
              full
                ? "flex min-h-0 w-full flex-1 flex-col"
                : "mx-auto w-full max-w-345",
            )}
          >
            {children}
          </div>
        </main>
        <SaveBar />
      </div>
    </div>
  );
}
