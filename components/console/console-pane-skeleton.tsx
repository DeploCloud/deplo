"use client";

import { useTranslations } from "next-intl";
import { Eraser, TerminalSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { CopyButton } from "@/components/shared/copy-button";
import { DownloadButton } from "@/components/shared/download-button";
import { PaneTitleLink, type PaneTitle } from "@/components/shared/pane-title";
import { ConsoleStatus } from "./console-status";
import { ShellPicker, NO_OP, ModeTabs } from "./console-pane";

/** The pane before its page has loaded: the toolbar idle over an empty terminal. */
export function ConsolePaneSkeleton({ title }: { title: PaneTitle }) {
  const t = useTranslations("monitoring.console");
  return (
    <Tabs value="exec" className="flex min-h-0 flex-1 flex-col">
      <div
        inert
        className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2"
      >
        <TerminalSquare className="size-4 shrink-0 text-muted-foreground" />
        <PaneTitleLink title={title} loading />
        <span className="shrink-0 font-mono text-xs text-muted-foreground">
          <Bone>db-database</Bone>
        </span>
        <Bone box>
          <ConsoleStatus label={t("running")} tone="good" />
        </Bone>
        <ShellPicker value="auto" onChange={NO_OP} />
        <ModeTabs attachable />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            disabled
            aria-label={t("clear")}
            className="size-9"
          >
            <Eraser className="size-3.5" />
          </Button>
          <CopyButton value="" size="icon" className="size-9" />
          <DownloadButton
            value=""
            filename="console.txt"
            size="icon"
            className="size-9"
          />
        </div>
      </div>
      <TabsContent
        value="exec"
        className="mt-0 flex min-h-0 flex-1 flex-col focus-visible:ring-0"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 bg-terminal p-2" />
        </div>
      </TabsContent>
    </Tabs>
  );
}
