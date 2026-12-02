"use client";

import * as React from "react";
import { toast } from "sonner";
import { Copy, RefreshCw } from "lucide-react";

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
  function copy() {
    void navigator.clipboard
      .writeText(picked.map((s) => s.ip).join("\n"))
      .then(() =>
        toast.success(
          `Copied ${picked.length} address${picked.length === 1 ? "" : "es"}`,
        ),
      );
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
        Check status
      </Button>
      <Button variant="ghost" size="sm" onClick={copy}>
        <Copy className="size-4" />
        Copy addresses
      </Button>
      {children}
    </SelectionBar>
  );
}
