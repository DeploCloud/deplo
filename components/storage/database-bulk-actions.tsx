"use client";

import { useTranslations } from "next-intl";
import { Play, Square, RotateCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function DatabaseBulkActions({
  canControl,
  canDelete,
  onStart,
  onStop,
  onRestart,
  onDelete,
}: {
  canControl: boolean;
  canDelete: boolean;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onDelete: () => void;
}) {
  const ta = useTranslations("databases.actions");
  return (
    <>
      {canControl && (
        <>
          <Button variant="ghost" size="sm" onClick={onStart}>
            <Play className="size-4" />
            {ta("start")}
          </Button>
          <Button variant="ghost" size="sm" onClick={onStop}>
            <Square className="size-4" />
            {ta("stop")}
          </Button>
          <Button variant="ghost" size="sm" onClick={onRestart}>
            <RotateCw className="size-4" />
            {ta("restart")}
          </Button>
        </>
      )}
      {canDelete && (
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          onClick={onDelete}
        >
          <Trash2 className="size-4" />
          {ta("delete")}
        </Button>
      )}
    </>
  );
}
