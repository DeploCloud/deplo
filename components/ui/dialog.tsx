"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useNestedLayerDismissGuard } from "@/components/ui/use-nested-layer-dismiss-guard";
import { overlayAutoFocus } from "@/components/ui/overlay-autofocus";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { DiscardPrompt, SheetHandle } from "@/components/ui/sheet-chrome";
import { useSheetDrag } from "@/components/ui/use-sheet-drag";
import { useSheetToastRoom } from "@/components/ui/sheet-toast-room";
import { useOverlayStack } from "@/components/ui/overlay-stack";
import {
  OverlayRoot,
  playExit,
  useOverlayExit,
  useOverlayOpen,
} from "@/components/ui/overlay-exit";
import { FADE, POP, RISE, RISE_SCRIM } from "@/components/motion/presets";
import { usePhone } from "@/components/motion/use-phone";

const Dialog = OverlayRoot;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay> & {
    // Over another modal, whose own scrim already covers the page.
    nested?: boolean;
  }
>(({ className, nested, ...props }, ref) => {
  const phone = usePhone();
  const fade = phone ? RISE_SCRIM : FADE;
  return (
    <DialogPrimitive.Overlay forceMount asChild ref={ref} {...props}>
      <motion.div
        data-slot="sheet-scrim"
        className={cn(
          // pointer-events-auto: Radix sets pointer-events:none on <body> while a modal is open and the overlay would INHERIT it.
          // z-[45], never z-50: overlay and content are SEPARATE portals, so a close+reopen can append the
          // overlay after the content, and an equal z-index then paints the scrim over the dialog.
          // Closing lets the page go at once, never a click lost to a fading scrim. `!`: Radix inlines auto.
          "pointer-events-auto fixed inset-0 z-[45] bg-black/70 backdrop-blur-sm data-[state=closed]:pointer-events-none!",
          className,
        )}
        {...fade}
        animate={nested ? fade.exit : fade.animate}
      />
    </DialogPrimitive.Overlay>
  );
});
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    hideClose?: boolean;
    selfManaged?: boolean;
    overlayClassName?: string;
  }
>(
  (
    {
      className,
      children,
      hideClose,
      selfManaged,
      overlayClassName,
      onInteractOutside,
      onOpenAutoFocus,
      onCloseAutoFocus,
      ...props
    },
    ref,
  ) => {
    const t = useTranslations("common");
    const nestedLayerJustDismissed = useNestedLayerDismissGuard();
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const overlayRef = React.useRef<HTMLDivElement | null>(null);
    const open = useOverlayOpen();
    const { covered, nested, returnFocus } = useOverlayStack(open);
    const phone = usePhone();
    const motionProps = phone ? RISE : POP;
    const shown = useOverlayExit(children, [
      [contentRef, playExit(motionProps)],
      [overlayRef, playExit(phone ? RISE_SCRIM : FADE)],
    ]);
    useSheetToastRoom(contentRef, open && phone);
    const sheet = useSheetDrag();
    const sheetRef = sheet.ref;
    // A flush dialog pads its own sections: the sheet adds only the pill's room and the safe area.
    const flush = /(^|\s)p-0(\s|$)/.test(className ?? "");
    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        contentRef.current = node;
        sheetRef(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref, sheetRef],
    );
    return (
      <AnimatePresence>
        {open && (
          <DialogPortal forceMount>
            <DialogOverlay
              ref={overlayRef}
              nested={nested}
              className={overlayClassName}
            />
            <DialogPrimitive.Content
              forceMount
              asChild
              ref={setRefs}
              {...sheet.handlers}
              onInteractOutside={(event) => {
                if (nestedLayerJustDismissed()) {
                  event.preventDefault();
                  return;
                }
                onInteractOutside?.(event);
                if (!event.defaultPrevented) sheet.guardOutside(event);
              }}
              onOpenAutoFocus={(event) => {
                onOpenAutoFocus?.(event);
                overlayAutoFocus(event, contentRef.current);
              }}
              onCloseAutoFocus={(event) => {
                onCloseAutoFocus?.(event);
                returnFocus(event);
              }}
              {...props}
            >
              <motion.div
                data-slot="sheet"
                className={cn(
                  "fixed top-[50%] left-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] grid-cols-[minmax(0,1fr)] gap-4 rounded-3xl border border-border bg-background p-6 shadow-2xl",
                  // Below md every dialog is a bottom sheet: no X, it closes by dragging or on the backdrop.
                  "max-md:top-auto max-md:bottom-0 max-md:left-0 max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-t-3xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:bg-card max-md:shadow-[0_-12px_40px_rgb(0_0_0/0.55)]",
                  flush
                    ? "max-md:pt-2 max-md:pb-[env(safe-area-inset-bottom)]"
                    : "max-md:px-5 max-md:pt-[30px] max-md:pb-[calc(env(safe-area-inset-bottom)+16px)]",
                  !selfManaged && "max-h-[85dvh] grid-rows-[minmax(0,1fr)]",
                  className,
                )}
                style={{ translateY: sheet.offset }}
                {...motionProps}
                animate={covered ? motionProps.exit : motionProps.animate}
              >
                <SheetHandle />
                {selfManaged ? (
                  shown
                ) : (
                  // A modal never jumps: content that appears or loads grows it smoothly.
                  <div
                    className={cn(
                      "grid min-h-0 grid-cols-[minmax(0,1fr)] overflow-y-auto",
                      !flush && "focus-safe-scroll",
                    )}
                  >
                    <AnimatedHeight
                      scroll={false}
                      className="grid grid-cols-[minmax(0,1fr)] gap-4"
                    >
                      {shown}
                    </AnimatedHeight>
                  </div>
                )}
                {!hideClose && (
                  <DialogPrimitive.Close
                    type="button"
                    data-overlay-close=""
                    className="absolute top-4 right-4 cursor-pointer rounded-md opacity-60 transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:sr-only"
                  >
                    <X className="size-4" />
                    <span className="sr-only">{t("close")}</span>
                  </DialogPrimitive.Close>
                )}
                {sheet.confirmDiscard && (
                  <DiscardPrompt
                    onKeep={sheet.keepEditing}
                    onDiscard={sheet.discard}
                  />
                )}
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPortal>
        )}
      </AnimatePresence>
    );
  },
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-sheet-drag
    data-slot="dialog-header"
    className={cn(
      "flex flex-col space-y-1.5 text-left max-md:touch-none",
      className,
    )}
    {...props}
  />
);
DialogHeader.displayName = "DialogHeader";

// A two-control footer splits, secondary far left; toArray means an absent {cond && <Button/>} does not count, and sm:justify-end opts out.
const DialogFooter = ({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="dialog-footer"
    className={cn(
      "flex flex-col-reverse gap-2 sm:flex-row",
      React.Children.toArray(children).length === 2
        ? "justify-between max-sm:flex-row max-md:[&>*]:min-w-[110px]"
        : "sm:justify-end",
      className,
    )}
    {...props}
  >
    {children}
  </div>
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg leading-snug font-semibold tracking-tight",
      className,
    )}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    data-slot="dialog-description"
    className={cn(
      "text-sm leading-relaxed text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground",
      className,
    )}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
