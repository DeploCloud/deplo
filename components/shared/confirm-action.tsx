"use client";

import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CopyButton } from "@/components/shared/copy-button";
import type { ActionResult } from "@/lib/result";
import { cn } from "@/lib/utils";
import { useAction } from "@/lib/use-graphql";
import { Spinner } from "@/components/ui/spinner";

export function ConfirmAction({
  trigger,
  open: controlledOpen,
  onOpenChange,
  title,
  description,
  confirmLabel: confirmLabelProp,
  variant = "destructive",
  consequence,
  successMessage,
  confirmText,
  confirmDisabled = false,
  optimistic = false,
  extra,
  onContinue,
  onBack,
  onConfirm,
}: {
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  variant?: "destructive" | "default";
  consequence?: React.ReactNode;
  successMessage?: string;
  confirmText?: string;
  confirmDisabled?: boolean;
  optimistic?: boolean;
  extra?: React.ReactNode;
  /** A first step: submitting moves on instead of confirming. */
  onContinue?: () => void;
  /** The step after it: Back takes the place of Cancel. */
  onBack?: () => void;
  onConfirm: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("shared.confirm");
  const tc = useTranslations("common");
  const confirmLabel = onContinue
    ? tc("continue")
    : (confirmLabelProp ?? t("confirm"));
  const [internalOpen, setInternalOpen] = React.useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const [pending, startAction] = useAction();
  const [typed, setTyped] = React.useState("");

  const setOpen = (v: boolean) => {
    if (!v) setTyped("");
    onOpenChange?.(v);
    if (!isControlled) setInternalOpen(v);
  };

  const typedOk = !confirmText || typed === confirmText;

  const formRef = React.useRef<HTMLFormElement>(null);
  const second = Boolean(onBack);
  React.useEffect(() => {
    if (second) formRef.current?.querySelector("input")?.focus();
  }, [second]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    handleConfirm();
  }

  function handleConfirm() {
    if (!typedOk || confirmDisabled) return;
    if (onContinue) return onContinue();
    if (optimistic) {
      setOpen(false);
      void onConfirm()
        .then((res) => {
          if (res.ok) {
            if (successMessage) toast.success(successMessage);
          } else {
            toast.error(res.error);
          }
        })
        .catch((e: unknown) => toast.error((e as Error).message));
      return;
    }
    startAction(async () => {
      const res = await onConfirm();
      if (res.ok) {
        if (successMessage) toast.success(successMessage);
        setOpen(false);
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="text-balance">
            {description}
          </DialogDescription>
        </DialogHeader>
        <form ref={formRef} className="grid gap-4" onSubmit={onSubmit}>
          {consequence && <ConsequenceNote>{consequence}</ConsequenceNote>}
          {extra}
          {confirmText && (
            <TypeToConfirm
              text={confirmText}
              value={typed}
              onChange={setTyped}
            />
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={onBack ?? (() => setOpen(false))}
              disabled={pending}
            >
              {tc(onBack ? "back" : "cancel")}
            </Button>
            <Button
              type="submit"
              variant={onContinue ? "default" : variant}
              disabled={pending || !typedOk || confirmDisabled}
              aria-busy={pending}
              aria-label={pending ? confirmLabel : undefined}
            >
              <span className="grid place-items-center">
                <span
                  className={cn(
                    "col-start-1 row-start-1",
                    pending && "invisible",
                  )}
                >
                  {confirmLabel}
                </span>
                {pending && (
                  <Spinner className="col-start-1 row-start-1 size-4" />
                )}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Type <name> to confirm", with the field it is typed in. */
export function TypeToConfirm({
  text,
  value,
  onChange,
}: {
  text: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("shared.confirm");
  const id = React.useId();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
        <Label
          htmlFor={id}
          className="inline-flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground"
        >
          {t("typePrefix")}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs break-all text-foreground">
            {text}
          </code>
        </Label>
        <CopyButton value={text} className="size-6" />
        <Label htmlFor={id} className="text-xs text-muted-foreground">
          {t("typeSuffix")}
        </Label>
      </div>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
    </div>
  );
}

export function ConsequenceNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive-wash p-3 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="text-balance">{children}</span>
    </p>
  );
}
