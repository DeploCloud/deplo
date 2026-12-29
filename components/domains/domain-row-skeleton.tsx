"use client";

import { useTranslations } from "next-intl";
import {
  Star,
  Trash2,
  ExternalLink,
  RefreshCw,
  Network,
  Pencil,
} from "lucide-react";
import { TableCell, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { RowActions } from "@/components/shared/row-actions";
import { StatusBadge } from "@/components/shared/status-badge";
import { CloudflareIcon } from "@/components/shared/service-icons";
import { ROW } from "./domain-row";

// A primary domain's row while the tab loads, shaped like the common case: a port, a provider
// chip and a status still being checked.
export function DomainRowSkeleton() {
  const t = useTranslations("domains.row");
  const tb = useTranslations("domains.badges");
  const noOpActions = [
    { label: t("edit"), icon: Pencil, disabled: true },
    { label: t("remove"), icon: Trash2, destructive: true, disabled: true },
  ];
  return (
    <TableRow className={ROW}>
      <TableCell className="max-md:basis-full">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Bone>web-app.example.com</Bone>
            <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
          </span>
          <Bone box>
            <Badge variant="secondary" className="gap-1">
              <Star className="size-3" />
              {tb("primary")}
            </Badge>
          </Bone>
          <Bone box>
            <Badge variant="outline" className="gap-1 font-mono">
              <Network className="size-3" />
              :3000
            </Badge>
          </Bone>
          <Bone box>
            <Badge variant="outline" className="gap-1">
              <CloudflareIcon className="size-3" />
              Cloudflare
            </Badge>
          </Bone>
        </div>
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1">
          <Bone box>
            <StatusBadge status="cloudflare" />
          </Bone>
          <Bone box>
            <Button variant="ghost" size="icon-sm" disabled>
              <RefreshCw className="size-3.5" />
            </Button>
          </Bone>
        </span>
      </TableCell>
      <TableCell className="text-right max-md:ml-auto">
        <RowActions title={t("skeletonTitle")} actions={noOpActions}>
          <div className="flex items-center justify-end gap-1">
            {[Trash2, Pencil].map((Icon, i) => (
              <Bone box key={i}>
                <Button variant="ghost" size="icon-sm" disabled>
                  <Icon className="size-4" />
                </Button>
              </Bone>
            ))}
          </div>
        </RowActions>
      </TableCell>
    </TableRow>
  );
}
