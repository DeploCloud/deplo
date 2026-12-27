"use client";

import * as React from "react";
import { toast } from "sonner";
import { Copy, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";

import { copyText } from "@/lib/clipboard";
import { Button } from "@/components/ui/button";
import { SelectionBar } from "@/components/shared/card-selection";

/** What a bulk action needs to know about a server. */
export interface BulkServer {
  id: string;
  name: string;
  ip: string;
}

/** The floating bar over picked servers: what every selection offers, plus the actions of where it is. */
export function ServerSelectionBar({
  picked,
  onSelectAll,
  onClear,
  onCheck,
  children,
}: {
  picked: BulkServer[];
  onSelectAll: () => void;
  onClear: () => void;
  onCheck: (ids: string[]) => void;
  children?: React.ReactNode;
}) {
  const t = useTranslations("servers.bulk");
  async function copy() {
    if (await copyText(picked.map((s) => s.ip).join("\n")))
      toast.success(t("copied", { count: picked.length }));
  }
  return (
    <SelectionBar
      count={picked.length}
      onSelectAll={onSelectAll}
      onClear={onClear}
    >
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onCheck(picked.map((s) => s.id))}
      >
        <RefreshCw className="size-4" />
        {t("checkStatus")}
      </Button>
      <Button variant="ghost" size="sm" onClick={copy}>
        <Copy className="size-4" />
        {t("copyAddresses")}
      </Button>
      {children}
    </SelectionBar>
  );
}
