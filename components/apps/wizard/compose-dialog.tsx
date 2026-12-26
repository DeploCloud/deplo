"use client";

import * as React from "react";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import { useBrand } from "@/components/brand/brand-provider";
import { ComposeEditor } from "@/components/apps/compose-editor";
import { ComposeLintSummary } from "@/components/apps/compose-lint-summary";
import {
  hasBlockingErrors,
  type LintDiagnostic,
} from "@/lib/deploy/compose-lint/diagnostics";
import {
  composeFacts,
  type ComposeFacts,
} from "@/lib/deploy/compose-lint/facts";

export function ComposeDialog({
  open,
  onOpenChange,
  value,
  onSave,
  title = "Docker Compose",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string;
  onSave: (compose: string, facts: ComposeFacts) => void;
  title?: string;
}) {
  const brand = useBrand().name;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <ComposeBody
          value={value}
          title={title}
          onCancel={() => onOpenChange(false)}
          onSave={(compose) => {
            onSave(compose, composeFacts(compose, brand));
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ComposeBody({
  value,
  title,
  onCancel,
  onSave,
}: {
  value: string;
  title: string;
  onCancel: () => void;
  onSave: (compose: string) => void;
}) {
  const t = useTranslations("newApp.composeDialog");
  const tc = useTranslations("common");
  const [draft, setDraft] = React.useState(value);
  const [diagnostics, setDiagnostics] = React.useState<LintDiagnostic[]>([]);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <FileText className="size-4" />
          {title}
        </DialogTitle>
        <DialogDescription>
          {t("description")} <DocsLink topic="compose.overview" />
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <ComposeEditor
          value={draft}
          onChange={setDraft}
          onDiagnostics={setDiagnostics}
          minHeight={420}
        />
        <ComposeLintSummary diagnostics={diagnostics} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {tc("cancel")}
        </Button>
        <Button
          type="button"
          disabled={hasBlockingErrors(diagnostics)}
          onClick={() => onSave(draft)}
        >
          {tc("save")}
        </Button>
      </DialogFooter>
    </>
  );
}
