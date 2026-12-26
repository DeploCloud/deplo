"use client";

import * as React from "react";

import { onDemand } from "@/components/shared/on-demand";
import { openPalette, togglePalette, usePaletteOpen } from "../palette-open";
import type { CommandPaletteProps } from "./palette-dialog";

const PaletteDialog = onDemand(() =>
  import("./palette-dialog").then((m) => m.PaletteDialog),
);

export function CommandPalette(props: CommandPaletteProps) {
  const open = usePaletteOpen();

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        togglePalette();
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        if (target?.closest("input, textarea, [contenteditable='true']"))
          return;
        e.preventDefault();
        openPalette();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return <PaletteDialog {...props} open={open} />;
}
