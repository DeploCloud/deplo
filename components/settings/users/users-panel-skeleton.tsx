"use client";

import { useTranslations } from "next-intl";
import { MoreHorizontal, ChevronRight } from "lucide-react";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { UsersHeader } from "./users-header";
import { UsersToolbar } from "./users-toolbar";

// One option, so the facet draws as it will once loaded, not as an empty one.
const PLACEHOLDER_OPTIONS = [{ value: "", label: "" }];
const noop = () => {};
const SKELETON_USERS = ["@username", "@user", "@longer-name", "@name"];

export function UsersPanelSkeleton() {
  const t = useTranslations("members.users");
  return (
    <div className="space-y-6" aria-busy>
      <UsersHeader count={null} />
      <UsersToolbar
        query=""
        onQuery={noop}
        view="grid"
        onView={noop}
        teams={{ options: PLACEHOLDER_OPTIONS, counts: {} }}
        picked={{ team: [], access: [], status: [] }}
        onPick={noop}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {SKELETON_USERS.map((handle) => (
          <div
            key={handle}
            className="flex items-center gap-3 rounded-xl border border-border p-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-sm font-medium">
                    <Bone>{handle}</Bone>
                  </p>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  <Bone>{t("skeletonMeta")}</Bone>
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mr-1 shrink-0"
              disabled
              aria-hidden
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
