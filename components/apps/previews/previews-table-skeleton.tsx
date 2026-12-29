"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, Logs, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import { SortableHead, type SortState } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ROW_ACTIONS_CELL } from "@/components/shared/row-actions-cell";
import { StatusBadge } from "@/components/shared/status-badge";
import { type PreviewColumn } from "./previews-table";

export function PreviewsTableFrame({
  sort = null,
  onSort,
  children,
}: {
  sort?: SortState<PreviewColumn>;
  onSort?: (column: PreviewColumn) => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("deployments.previews.columns");
  const head = (column: PreviewColumn, label: string, className?: string) =>
    onSort ? (
      <SortableHead
        column={column}
        sort={sort}
        onSort={onSort}
        className={className}
      >
        {label}
      </SortableHead>
    ) : (
      <TableHead className={className}>{label}</TableHead>
    );
  return (
    <Card className="overflow-hidden p-0">
      <Table>
        <TableHeader>
          <TableRow>
            {head("pr", t("pr"))}
            {head("status", t("status"), "w-[140px]")}
            {head("preview", t("preview"))}
            {head("updated", t("updated"), "w-[120px]")}
            <TableHead className="w-[120px] text-right">
              {t("actions")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </Card>
  );
}

// Two open pull requests, their values boned, for the tab's loading state.
export function PreviewsTableSkeleton() {
  const t = useTranslations("deployments.previews");
  return (
    <div className="space-y-3">
      <PreviewsTableFrame>
        {[0, 1].map((i) => (
          <TableRow key={i}>
            <TableCell>
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <Bone>{t("skeletonTitle")}</Bone>
              </span>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <Bone>feature-branch to main</Bone>
              </p>
            </TableCell>
            <TableCell>
              <Bone box>
                <StatusBadge status="ready" />
              </Bone>
            </TableCell>
            <TableCell>
              <span className="font-mono text-xs">
                <Bone>app-pr-12.example.com</Bone>
              </span>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              <Bone>2 hours ago</Bone>
            </TableCell>
            <TableCell className={`text-right ${ROW_ACTIONS_CELL}`}>
              <div className="flex items-center justify-end gap-1">
                {[ExternalLink, Logs, MoreHorizontal].map((Icon, n) => (
                  <Bone box key={n} className={n < 2 ? "max-md:hidden" : ""}>
                    <Button size="icon" variant="ghost" disabled>
                      <Icon className="size-4" />
                    </Button>
                  </Bone>
                ))}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </PreviewsTableFrame>
    </div>
  );
}
